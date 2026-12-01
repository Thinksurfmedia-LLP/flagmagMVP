import mongoose from "mongoose";
import Play from "@/models/Play";
import Team from "@/models/Team";
import Game from "@/models/Game";
import League from "@/models/League";
import Player from "@/models/Player";
import ImportedStatLine from "@/models/ImportedStatLine";
import { isNoStatsTeamName } from "@/lib/noStatsTeams";
import { findGameTeamsWithPlayers } from "@/lib/gameTeams";
import { computePasserRating, importedLinesToStatRows, passingDerived } from "@/lib/importedStats";
import {
    addUnattributedPass,
    buildUnattributedPassWarning,
    isUnattributablePassType,
    mergeUnattributedPasses,
} from "@/lib/unattributedPasses";
import { createFingerprintCache } from "@/lib/fingerprintCache";
import { createTtlMemo } from "@/lib/ttlMemo";
import { fingerprintOf } from "@/lib/dataFingerprint";

// Passer rating — the legacy Xflag 5-factor formula. Implementation moved to
// importedStats.js (pure, unit-tested) and re-exported here for existing importers.
export { computePasserRating };

/**
 * Load the legacy-imported stat lines for the given games and convert them
 * into aggregateStats-shaped rows, grouped by game id. Team names come from
 * each game's current teamA/teamB snapshot via the line's side, exactly like
 * Play-derived rows.
 * @returns {Promise<Record<string, {passing, receiving, rushing, defensive}>>}
 */
async function loadImportedRowsByGame(games) {
    const gameById = new Map(games.map((g) => [String(g._id), g]));
    // Only what importedLinesToStatRows reads — the rest (source, timestamps,
    // league) is ~30% of each document and this query is bandwidth-bound.
    const lines = await ImportedStatLine.find({ game: { $in: [...gameById.keys()] } })
        .select("game player side jerseyNumber passing receiving rushing defensive")
        .lean();
    if (!lines.length) return {};

    // Looked up separately rather than via populate(): a populated ref to a
    // since-deleted Player comes back null, which would collapse every such
    // line onto one "null" playerId when rows are merged per player.
    const playerIds = [...new Set(lines.map((l) => String(l.player)))];
    const players = await Player.find({ _id: { $in: playerIds } }).select("name photo").lean();
    const playerById = new Map(players.map((p) => [String(p._id), p]));

    const linesByGame = {};
    for (const line of lines) {
        const gid = String(line.game);
        const game = gameById.get(gid);
        const playerId = String(line.player);
        const player = playerById.get(playerId);
        (linesByGame[gid] ||= []).push({
            ...line,
            playerId,
            playerName: player?.name || "Former player",
            playerPhoto: player?.photo || "",
            teamName: line.side === "A" ? game.teamA.name : game.teamB.name,
        });
    }

    const rowsByGame = {};
    for (const [gid, gameLines] of Object.entries(linesByGame)) {
        rowsByGame[gid] = importedLinesToStatRows(gameLines);
    }
    return rowsByGame;
}

const IMPORTED_CATEGORY_FIELDS = {
    passing: ["atts", "comp", "yards", "tds", "pat", "ints", "sacks", "safety"],
    receiving: ["receptions", "yards", "tds", "pat"],
    rushing: ["atts", "yards", "tds", "pat"],
    defensive: ["dint", "dintTD", "dtd", "dpat", "dsacks", "dsafety", "fumbles", "flagPulls"],
};

// importedStats.hasCategoryStats, as an aggregation expression.
const importedCategoryHasStats = (cat) => ({
    $gt: [{ $add: IMPORTED_CATEGORY_FIELDS[cat].map((f) => ({ $abs: { $ifNull: [`$${cat}.${f}`, 0] } })) }, 0],
});

/**
 * A league's imported stat lines summed per player and team inside MongoDB —
 * the same rows loadImportedRowsByGame + per-game merging would produce, but
 * one document per player-team instead of one per player per game. Season
 * stats pull every line of every game, and the Atlas link is bandwidth-bound
 * (Fall 2010's 4S Poway: 1,100 lines, ~5s), so this is the cold-compute cost.
 *
 * Returns, per category, rows keyed like computeSeasonStatsUncached's merge
 * (`playerId|||teamName`) plus the ids of the games each row has stats in,
 * so games-played can still be unioned with play-derived games exactly.
 * @returns {Promise<Record<"passing"|"receiving"|"rushing"|"defensive", Array<{key, row, gameIds: string[]}>>>}
 */
async function loadImportedTotals(gameIds) {
    const gameOrder = new Map(gameIds.map((id, i) => [String(id), i]));
    const sums = (cat) => Object.fromEntries(
        IMPORTED_CATEGORY_FIELDS[cat].map((f) => [`${cat}_${f}`, { $sum: { $ifNull: [`$${cat}.${f}`, 0] } }])
    );
    // Each game the row has stats in, with the jersey worn there: per-game
    // merging took a row's jersey from its first game in league game order.
    const games = (cat) => ({
        $addToSet: { $cond: [importedCategoryHasStats(cat), { g: "$game", j: "$jerseyNumber" }, "$$REMOVE"] },
    });
    const totals = await ImportedStatLine.aggregate([
        { $match: { game: { $in: gameIds } } },
        {
            $lookup: {
                from: Game.collection.name,
                localField: "game",
                foreignField: "_id",
                as: "g",
                pipeline: [{ $project: { _id: 0, a: "$teamA.name", b: "$teamB.name", noStatsSide: 1 } }],
            },
        },
        { $unwind: "$g" },
        // Team name comes from the game's current snapshot via the line's side
        // (as in loadImportedRowsByGame), and the noStatsSide team's rows are
        // dropped by that name (as excludeNoStatsSide does).
        { $addFields: { teamName: { $cond: [{ $eq: ["$side", "A"] }, "$g.a", "$g.b"] } } },
        {
            $match: {
                $expr: {
                    $not: [{
                        $and: [
                            { $in: ["$g.noStatsSide", ["A", "B"]] },
                            { $eq: ["$teamName", { $cond: [{ $eq: ["$g.noStatsSide", "A"] }, "$g.a", "$g.b"] }] },
                        ],
                    }],
                },
            },
        },
        {
            $group: {
                _id: { player: "$player", teamName: "$teamName" },
                ...sums("passing"), ...sums("receiving"), ...sums("rushing"), ...sums("defensive"),
                passingGames: games("passing"),
                receivingGames: games("receiving"),
                rushingGames: games("rushing"),
                defensiveGames: games("defensive"),
            },
        },
    ]);
    if (!totals.length) return { passing: [], receiving: [], rushing: [], defensive: [] };

    // Looked up separately rather than via $lookup for the same reason as in
    // loadImportedRowsByGame: a since-deleted Player must keep its own id.
    const playerIds = [...new Set(totals.map((t) => String(t._id.player)))];
    const players = await Player.find({ _id: { $in: playerIds } }).select("name photo").lean();
    const playerById = new Map(players.map((p) => [String(p._id), p]));

    const out = { passing: [], receiving: [], rushing: [], defensive: [] };
    for (const t of totals) {
        const playerId = String(t._id.player);
        const player = playerById.get(playerId);
        const base = {
            playerId,
            playerName: player?.name || "Former player",
            playerPhoto: player?.photo || "",
            teamName: t._id.teamName || "",
            legacy: true, // old-site stats: derived columns use its formulas
        };
        for (const cat of Object.keys(IMPORTED_CATEGORY_FIELDS)) {
            const played = (t[`${cat}Games`] || [])
                .map(({ g, j }) => ({ gid: String(g), jersey: j }))
                .sort((a, b) => gameOrder.get(a.gid) - gameOrder.get(b.gid));
            if (!played.length) continue;
            const gameIdsForCat = played.map((p) => p.gid);
            const firstJersey = played[0].jersey;
            const row = { ...base, jerseyNumber: firstJersey != null ? String(firstJersey) : "" };
            for (const f of IMPORTED_CATEGORY_FIELDS[cat]) row[f] = t[`${cat}_${f}`] || 0;
            out[cat].push({ key: `${playerId}|||${base.teamName}`, row, gameIds: gameIdsForCat });
        }
    }
    return out;
}

function appendImportedRows(stats, importedRows) {
    if (!importedRows) return stats;
    return {
        passing: [...stats.passing, ...importedRows.passing],
        receiving: [...stats.receiving, ...importedRows.receiving],
        rushing: [...stats.rushing, ...importedRows.rushing],
        defensive: [...stats.defensive, ...importedRows.defensive],
    };
}

/**
 * Build a jersey-number-to-player lookup for a game, plus a flat
 * playerId → {playerName, playerPhoto} index across both rosters (used to
 * display a play's FROZEN passerPlayer/receiverPlayer/etc — see
 * resolvePlayerField below — since that path already knows the playerId and
 * only needs name/photo, not a jersey-number lookup).
 * Returns { rosterMap: { A: { "12": { playerId, playerName, playerPhoto, jerseyNumber } }, B: {...} }, teamNamesByAB, playerInfoById }
 */
async function buildRosterMap(game, orgId) {
    // By teamId (league-scoped name match for older games) — two unrelated
    // real teams can share a name across different leagues (e.g. a
    // "Warriors" in Chino and a different "Warriors" in Temecula); a
    // name-only match could pull the WRONG team's roster into this game's
    // stats.
    const { teamA, teamB } = await findGameTeamsWithPlayers(game, orgId);

    const rosterMap = {};
    const playerInfoById = {};
    const teamNamesByAB = { A: game.teamA.name, B: game.teamB.name };

    for (const [side, team] of [["A", teamA], ["B", teamB]]) {
        if (!team) continue;
        const map = {};
        for (const p of team.players || []) {
            const playerId = String(p.player?._id || p.player);
            const info = {
                playerId,
                playerName: p.player?.name || "",
                playerPhoto: p.player?.photo || "",
                jerseyNumber: p.jerseyNumber != null ? String(p.jerseyNumber) : "",
            };
            playerInfoById[playerId] = info;

            // Two roster entries can share a jersey number when at most one
            // is active (a deactivated player keeps their old number until
            // reactivated — see Team.players[].active) — the active one
            // always wins this jersey-keyed slot, regardless of array
            // order, so an inactive holdover can never shadow whoever
            // actually wears the number now.
            const key = String(p.jerseyNumber);
            if (!map[key] || p.active !== false) {
                map[key] = info;
            }
        }
        rosterMap[side] = map;
    }

    return { rosterMap, teamNamesByAB, playerInfoById };
}

/**
 * Look up a player from a jersey number and team side — the LEGACY path,
 * only still correct for plays recorded before the frozen-identity fields
 * existed, or for a jersey number that genuinely never resolved at write
 * time. See resolvePlayerField for the path that should be used for
 * anything read off an actual Play document.
 */
function resolvePlayer(jerseyNumber, teamSide, rosterMap) {
    if (!jerseyNumber || !rosterMap[teamSide]) return null;
    return rosterMap[teamSide][String(jerseyNumber)] || null;
}

/**
 * Resolve one of a play's five player-carrying fields (passer/receiver/
 * rusher/defender/flagPull) to a player, preferring the frozen `<field>Player`
 * ID captured when the play was recorded (see resolvePlayPlayerIds) over a
 * live jersey-number lookup against the team's CURRENT roster. This is the
 * whole point of freezing the ID: a team's roster/jersey assignments get
 * reused season to season, so re-resolving old plays against today's roster
 * silently misattributes or drops historical stats once anything changes.
 *
 * Falls back to the legacy jersey-number lookup only when there's no frozen
 * ID (plays recorded before this field existed) — existing data keeps
 * behaving exactly as it did before this change.
 */
function resolvePlayerField(play, fieldKey, teamSide, rosterMap, playerInfoById) {
    const resolvedId = play[`${fieldKey}Player`];
    if (resolvedId) {
        const info = playerInfoById[String(resolvedId)];
        if (info) {
            return {
                playerId: String(resolvedId),
                playerName: info.playerName,
                playerPhoto: info.playerPhoto,
                // The number THIS play recorded them wearing, not whatever
                // they wear on the current roster (could differ, or they
                // could be off the roster entirely by now).
                jerseyNumber: play[fieldKey] || "",
            };
        }
        // Frozen ID points at a Player that no longer exists (deleted) —
        // fall through to the legacy lookup as a last resort.
    }
    return resolvePlayer(play[fieldKey], teamSide, rosterMap);
}

// Shared by anything that needs a bare jersey-number → playerId map (no
// name/photo needed) to freeze player identity at write time — e.g. the
// plays route, which already has each team's `players` array in hand from
// its own roster-emptiness check and doesn't need an extra populate() query.
export { buildRosterMap };

const FROZEN_PLAYER_FIELDS = ["passerPlayer", "receiverPlayer", "rusherPlayer", "defenderPlayer", "flagPullPlayer"];

/**
 * playerInfoById (from buildRosterMap / computeSeasonStatsUncached's own
 * roster fetch) only covers players CURRENTLY in a team's `players[]` array.
 * A player fully unassigned from the team (not just deactivated — removed
 * from the array entirely, e.g. via the Edit Player Info modal) drops out of
 * that map even though old plays still carry his frozen `<field>Player` ID.
 * Without this backfill, resolvePlayerField's "info not found" branch falls
 * through to the legacy jersey-number lookup against the CURRENT roster,
 * which either misattributes the play to whoever wears that number now or
 * silently drops the row if nobody does — losing a real historical
 * contribution instead of just showing it under an unassigned player.
 * Mutates playerInfoById in place with name/photo for any frozen player ID
 * referenced by `plays` that isn't already present.
 */
async function backfillPlayerInfo(playerInfoById, plays) {
    const missingIds = new Set();
    for (const play of plays) {
        for (const field of FROZEN_PLAYER_FIELDS) {
            const id = play[field];
            if (id && !playerInfoById[String(id)]) missingIds.add(String(id));
        }
    }
    if (missingIds.size === 0) return;

    const players = await Player.find({ _id: { $in: [...missingIds] } }).select("name photo").lean();
    for (const p of players) {
        playerInfoById[String(p._id)] = {
            playerId: String(p._id),
            playerName: p.name || "",
            playerPhoto: p.photo || "",
            jerseyNumber: "",
        };
    }
    // Frozen ID whose Player was since DELETED: keep the stat on a
    // "Former player" row instead of letting resolvePlayerField fall back to
    // the jersey-number lookup, which would credit it to whoever wears that
    // number on today's roster.
    for (const id of missingIds) {
        if (!playerInfoById[id]) {
            playerInfoById[id] = { playerId: id, playerName: "Former player", playerPhoto: "", jerseyNumber: "" };
        }
    }
}

/**
 * Given a play's raw fields (type, activeTeam, and whichever of
 * passer/receiver/rusher/defender/flagPull apply) and a rosterMap ({A:{jersey:{playerId}}, B:{...}}
 * — from buildRosterMap, or any equivalent jersey→{playerId} map), resolve
 * each field to a player ID using the exact same per-play-type "which side
 * does this field come from" rules aggregateStats uses below (passer/
 * receiver/rusher always from the acting team; defender always from the
 * other team; flagPull's side depends on play type — see each case).
 * Returns { passerPlayer, receiverPlayer, rusherPlayer, defenderPlayer, flagPullPlayer },
 * each either a player ID string or null. Called ONCE, when a play is
 * created/edited — the result is what gets frozen onto the Play document.
 */
export function resolvePlayPlayerIds({ type, activeTeam, passer, receiver, rusher, defender, flagPull }, rosterMap) {
    const at = activeTeam;
    const otherTeam = at === "A" ? "B" : "A";
    const result = {
        passerPlayer: null,
        receiverPlayer: null,
        rusherPlayer: null,
        defenderPlayer: null,
        flagPullPlayer: null,
    };
    const lookup = (jerseyNumber, side) => resolvePlayer(jerseyNumber, side, rosterMap)?.playerId || null;

    switch (type) {
        case "completion":
            result.passerPlayer = lookup(passer, at);
            result.receiverPlayer = lookup(receiver, at);
            result.flagPullPlayer = lookup(flagPull, otherTeam);
            break;
        case "incomplete":
            result.passerPlayer = lookup(passer, at);
            break;
        case "interception":
            result.passerPlayer = lookup(passer, at);
            result.defenderPlayer = lookup(defender, otherTeam);
            result.flagPullPlayer = lookup(flagPull, at);
            break;
        case "fumble":
            result.defenderPlayer = lookup(defender, otherTeam);
            result.flagPullPlayer = lookup(flagPull, at);
            break;
        case "sack":
            result.passerPlayer = lookup(passer, at);
            result.defenderPlayer = lookup(defender, otherTeam);
            break;
        case "run":
            result.rusherPlayer = lookup(rusher, at);
            result.flagPullPlayer = lookup(flagPull, otherTeam);
            break;
        default:
            break;
    }
    return result;
}

/**
 * Checks a play's raw fields against the SAME per-play-type role/side rules
 * as resolvePlayPlayerIds (must be kept in sync with that switch), but looks
 * for a jersey number that resolves to a player explicitly marked inactive
 * for that team (Team.players[].active === false, via a rosterMap built by
 * the plays route's own jerseyMap(), which — unlike buildRosterMap() above —
 * keeps inactive entries instead of dropping them, specifically so this can
 * still find and reject them).
 *
 * This is the actual enforcement point for "a deactivated player can't be
 * recorded in this team's games" — the roster GET route omitting them is
 * only a client-side convenience a stale/cached fetch could bypass. A
 * jersey number that isn't on the roster AT ALL is a different, pre-existing
 * tolerant case (silently resolves to null) that this deliberately leaves
 * alone.
 *
 * Returns { jerseyNumber, side } for the first conflict found, or null.
 */
export function findInactiveJerseyConflict({ type, activeTeam, passer, receiver, rusher, defender, flagPull }, rosterMap) {
    const at = activeTeam;
    const otherTeam = at === "A" ? "B" : "A";
    const isInactive = (jerseyNumber, side) => {
        if (!jerseyNumber) return false;
        const entry = rosterMap[side]?.[String(jerseyNumber)];
        return Boolean(entry && entry.active === false);
    };

    switch (type) {
        case "completion":
            if (isInactive(passer, at)) return { jerseyNumber: passer, side: at };
            if (isInactive(receiver, at)) return { jerseyNumber: receiver, side: at };
            if (isInactive(flagPull, otherTeam)) return { jerseyNumber: flagPull, side: otherTeam };
            return null;
        case "incomplete":
            return isInactive(passer, at) ? { jerseyNumber: passer, side: at } : null;
        case "interception":
            if (isInactive(passer, at)) return { jerseyNumber: passer, side: at };
            if (isInactive(defender, otherTeam)) return { jerseyNumber: defender, side: otherTeam };
            if (isInactive(flagPull, at)) return { jerseyNumber: flagPull, side: at };
            return null;
        case "fumble":
            if (isInactive(defender, otherTeam)) return { jerseyNumber: defender, side: otherTeam };
            if (isInactive(flagPull, at)) return { jerseyNumber: flagPull, side: at };
            return null;
        case "sack":
            if (isInactive(passer, at)) return { jerseyNumber: passer, side: at };
            if (isInactive(defender, otherTeam)) return { jerseyNumber: defender, side: otherTeam };
            return null;
        case "run":
            if (isInactive(rusher, at)) return { jerseyNumber: rusher, side: at };
            if (isInactive(flagPull, otherTeam)) return { jerseyNumber: flagPull, side: otherTeam };
            return null;
        default:
            return null;
    }
}

/**
 * Same per-play-type "which side does this frozen field belong to" mapping
 * as resolvePlayPlayerIds, exposed on its own for callers that already have
 * the resolved `<field>Player` IDs on a play and just need to know whose
 * side each one is on — e.g. "every player who's ever recorded a stat for
 * THIS team" (see GET /api/teams/[id]/roster-history), which has to check,
 * for a play where this team could be on either side across its games,
 * whether a given resolved field actually belongs to this team's side for
 * that specific play.
 * Returns { passerPlayer: "A"|"B", ... } — only the keys that apply to `type`.
 */
export function getFieldSides(type, activeTeam) {
    const at = activeTeam;
    const otherTeam = at === "A" ? "B" : "A";
    switch (type) {
        case "completion": return { passerPlayer: at, receiverPlayer: at, flagPullPlayer: otherTeam };
        case "incomplete": return { passerPlayer: at };
        case "interception": return { passerPlayer: at, defenderPlayer: otherTeam, flagPullPlayer: at };
        case "fumble": return { defenderPlayer: otherTeam, flagPullPlayer: at };
        case "sack": return { passerPlayer: at, defenderPlayer: otherTeam };
        case "run": return { rusherPlayer: at, flagPullPlayer: otherTeam };
        default: return {};
    }
}

/**
 * Aggregate plays into per-player stats for 4 categories.
 *
 * @param {Array} plays - Array of Play documents
 * @param {Object} rosterMap - { A: { jerseyNum: playerInfo }, B: { ... } }
 * @param {Object} teamNamesByAB - { A: "Team A Name", B: "Team B Name" }
 * @param {Object} playerInfoById - { playerId: { playerName, playerPhoto } } — for resolving a play's frozen player IDs
 * @returns { passing: [...], receiving: [...], rushing: [...], defensive: [...] }
 */
function aggregateStats(plays, rosterMap, teamNamesByAB, playerInfoById) {
    // Accumulators keyed by playerId
    const passing = {};
    const receiving = {};
    const rushing = {};
    const defensive = {};

    function getOrInit(bucket, player, teamSide) {
        if (!bucket[player.playerId]) {
            bucket[player.playerId] = {
                playerId: player.playerId,
                playerName: player.playerName,
                playerPhoto: player.playerPhoto,
                jerseyNumber: player.jerseyNumber || "",
                teamName: teamNamesByAB[teamSide] || "",
                // Will be populated with stat-specific fields
            };
        }
        return bucket[player.playerId];
    }

    function inc(obj, field, amount = 1) {
        obj[field] = (obj[field] || 0) + amount;
    }

    // A completion/incompletion whose passer didn't resolve is never dropped:
    // it goes into the team's unattributed tally and gets a warning instead.
    let unattributedPassesByTeam = {};
    const warnings = [];
    function recordUnattributedPass(play, side) {
        const teamName = teamNamesByAB[side] || "";
        unattributedPassesByTeam = addUnattributedPass(unattributedPassesByTeam, teamName, play.type);
        warnings.push(buildUnattributedPassWarning({
            playId: play._id ? String(play._id) : null,
            playType: play.type,
            side,
            teamName,
            passerJersey: play.passer || "",
        }));
    }

    for (const play of plays) {
        const at = play.activeTeam; // "A" or "B"
        const otherTeam = at === "A" ? "B" : "A";
        const isTD = play.points === "Touch Down";
        const isPAT = play.points === "1 Pt." || play.points === "2 Pt.";
        const is1pt = play.points === "1 Pt.";
        const is2pt = play.points === "2 Pt.";

        switch (play.type) {
            case "completion": {
                // PASSER (from activeTeam)
                const passer = resolvePlayerField(play, "passer", at, rosterMap, playerInfoById);
                if (passer) {
                    const ps = getOrInit(passing, passer, at);
                    inc(ps, "atts");
                    inc(ps, "comp");
                    inc(ps, "yards", play.yards);
                    if (isTD) inc(ps, "tds");
                    if (is1pt) inc(ps, "pat1");
                    if (is2pt) inc(ps, "pat2", 2);
                } else {
                    recordUnattributedPass(play, at);
                }
                // RECEIVER (from activeTeam)
                const rcvr = resolvePlayerField(play, "receiver", at, rosterMap, playerInfoById);
                if (rcvr) {
                    const rs = getOrInit(receiving, rcvr, at);
                    inc(rs, "receptions");
                    inc(rs, "yards", play.yards);
                    if (isTD) inc(rs, "tds");
                    if (is1pt) inc(rs, "pat1");
                    if (is2pt) inc(rs, "pat2", 2);
                }
                // FLAG PULL (from other team — defensive)
                if (play.flagPull) {
                    const fp = resolvePlayerField(play, "flagPull", otherTeam, rosterMap, playerInfoById);
                    if (fp) {
                        const ds = getOrInit(defensive, fp, otherTeam);
                        inc(ds, "flagPulls");
                    }
                }
                break;
            }
            case "incomplete": {
                // PASSER (from activeTeam) — attempt but no completion
                const passer = resolvePlayerField(play, "passer", at, rosterMap, playerInfoById);
                if (passer) {
                    const ps = getOrInit(passing, passer, at);
                    inc(ps, "atts");
                } else {
                    recordUnattributedPass(play, at);
                }
                break;
            }
            case "interception": {
                // PASSER (from activeTeam) — attempt + interception thrown
                const passer = resolvePlayerField(play, "passer", at, rosterMap, playerInfoById);
                if (passer) {
                    const ps = getOrInit(passing, passer, at);
                    inc(ps, "atts");
                    inc(ps, "ints");
                }
                // DEFENDER (from other team) — defensive interception
                const defender = resolvePlayerField(play, "defender", otherTeam, rosterMap, playerInfoById);
                if (defender) {
                    const ds = getOrInit(defensive, defender, otherTeam);
                    inc(ds, "dint");
                    if (isTD) inc(ds, "dintTD");
                    if (is2pt) inc(ds, "dpat", 2);
                }
                // FLAG PULL (from activeTeam — pulling flag on defender running back)
                if (play.flagPull) {
                    const fp = resolvePlayerField(play, "flagPull", at, rosterMap, playerInfoById);
                    if (fp) {
                        const ds2 = getOrInit(defensive, fp, at);
                        inc(ds2, "flagPulls");
                    }
                }
                break;
            }
            case "fumble": {
                // DEFENDER (from other team) — recovered fumble
                const defender = resolvePlayerField(play, "defender", otherTeam, rosterMap, playerInfoById);
                if (defender) {
                    const ds = getOrInit(defensive, defender, otherTeam);
                    inc(ds, "fumbles");
                    if (isTD) inc(ds, "fumbleTD");
                    if (is2pt) inc(ds, "fumblePAT", 2);
                }
                // FLAG PULL (from activeTeam)
                if (play.flagPull) {
                    const fp = resolvePlayerField(play, "flagPull", at, rosterMap, playerInfoById);
                    if (fp) {
                        const ds2 = getOrInit(defensive, fp, at);
                        inc(ds2, "flagPulls");
                    }
                }
                break;
            }
            case "sack": {
                // PASSER (from activeTeam) — sacked
                const passer = resolvePlayerField(play, "passer", at, rosterMap, playerInfoById);
                if (passer) {
                    const ps = getOrInit(passing, passer, at);
                    inc(ps, "sacks");
                    if (play.safety) inc(ps, "safety");
                }
                // DEFENDER (from other team) — recorded the sack
                const defender = resolvePlayerField(play, "defender", otherTeam, rosterMap, playerInfoById);
                if (defender) {
                    const ds = getOrInit(defensive, defender, otherTeam);
                    inc(ds, "dsacks");
                    if (play.safety) inc(ds, "dsafety");
                }
                break;
            }
            case "run": {
                // RUSHER (from activeTeam)
                const rusher = resolvePlayerField(play, "rusher", at, rosterMap, playerInfoById);
                if (rusher) {
                    const rs = getOrInit(rushing, rusher, at);
                    inc(rs, "atts");
                    inc(rs, "yards", play.yards);
                    if (isTD) inc(rs, "tds");
                    if (is1pt) inc(rs, "pat1");
                    if (is2pt) inc(rs, "pat2", 2);
                }
                // FLAG PULL (from other team — defensive)
                if (play.flagPull) {
                    const fp = resolvePlayerField(play, "flagPull", otherTeam, rosterMap, playerInfoById);
                    if (fp) {
                        const ds = getOrInit(defensive, fp, otherTeam);
                        inc(ds, "flagPulls");
                    }
                }
                break;
            }
        }
    }

    // Format passing stats
    const passingRows = Object.values(passing).map((p) => {
        const atts = p.atts || 0;
        const comp = p.comp || 0;
        const yards = p.yards || 0;
        const tds = p.tds || 0;
        const ints = p.ints || 0;
        const pat = (p.pat1 || 0) + (p.pat2 || 0);

        const pct = atts > 0 ? ((comp / atts) * 100).toFixed(1) : "0.0";
        const ypc = comp > 0 ? (yards / comp).toFixed(1) : "0.0";

        return {
            playerId: p.playerId,
            playerName: p.playerName,
            playerPhoto: p.playerPhoto,
            jerseyNumber: p.jerseyNumber || "",
            teamName: p.teamName,
            atts,
            comp,
            yards,
            tds,
            pat,
            ints,
            sacks: p.sacks || 0,
            safety: p.safety || 0,
            pct: parseFloat(pct),
            ypc: parseFloat(ypc),
            rate: computePasserRating(atts, comp, yards, tds, ints, pat),
        };
    });

    // Format receiving stats
    const receivingRows = Object.values(receiving).map((r) => {
        const receptions = r.receptions || 0;
        const yards = r.yards || 0;
        const ypr = receptions > 0 ? (yards / receptions).toFixed(1) : "0.0";
        return {
            playerId: r.playerId,
            playerName: r.playerName,
            playerPhoto: r.playerPhoto,
            jerseyNumber: r.jerseyNumber || "",
            teamName: r.teamName,
            receptions,
            yards,
            tds: r.tds || 0,
            pat: (r.pat1 || 0) + (r.pat2 || 0),
            ypr: parseFloat(ypr),
        };
    });

    // Format rushing stats
    const rushingRows = Object.values(rushing).map((r) => {
        const atts = r.atts || 0;
        const yards = r.yards || 0;
        const ypc = atts > 0 ? (yards / atts).toFixed(1) : "0.0";
        return {
            playerId: r.playerId,
            playerName: r.playerName,
            playerPhoto: r.playerPhoto,
            jerseyNumber: r.jerseyNumber || "",
            teamName: r.teamName,
            atts,
            yards,
            tds: r.tds || 0,
            pat: (r.pat1 || 0) + (r.pat2 || 0),
            ypc: parseFloat(ypc),
        };
    });

    // Format defensive stats
    const defensiveRows = Object.values(defensive).map((d) => {
        const dintTD = d.dintTD || 0;
        const fumbleTD = d.fumbleTD || 0;
        const dtd = dintTD + fumbleTD;
        return {
            playerId: d.playerId,
            playerName: d.playerName,
            playerPhoto: d.playerPhoto,
            jerseyNumber: d.jerseyNumber || "",
            teamName: d.teamName,
            dint: d.dint || 0,
            dintTD,
            dtd,
            dpat: (d.dpat || 0) + (d.fumblePAT || 0),
            dsacks: d.dsacks || 0,
            dsafety: d.dsafety || 0,
            fumbles: d.fumbles || 0,
            flagPulls: d.flagPulls || 0,
        };
    });

    return {
        passing: passingRows,
        receiving: receivingRows,
        rushing: rushingRows,
        defensive: defensiveRows,
        unattributedPassesByTeam,
        warnings,
    };
}

// A team occupying a "No Stats Game" substitute slot (Game.noStatsSide — see
// the model comment) never contributes real stats, no matter whether that
// side currently shows the stand-in's name (mid-game) or has since been
// reverted to the real forfeiting team's name (after completion) — either
// way it's whatever teamNamesByAB[noStatsSide] resolves to *at this same
// query*, so filtering by that name always matches the rows aggregateStats
// just labeled with it.
function excludeNoStatsSide(rows, noStatsSide, teamNamesByAB) {
    if (!noStatsSide) return rows;
    const excludedName = teamNamesByAB[noStatsSide];
    return rows.filter((row) => row.teamName !== excludedName);
}

// Same rule as excludeNoStatsSide, for the unattributed-pass tallies (keyed by
// team name) and the warnings (carrying teamName).
function excludeNoStatsTeamTally(byTeam, noStatsSide, teamNamesByAB) {
    if (!noStatsSide) return byTeam;
    const excludedName = teamNamesByAB[noStatsSide];
    return Object.fromEntries(Object.entries(byTeam).filter(([teamName]) => teamName !== excludedName));
}

function excludeNoStatsWarnings(warnings, noStatsSide, teamNamesByAB) {
    if (!noStatsSide) return warnings;
    const excludedName = teamNamesByAB[noStatsSide];
    return warnings.filter((warning) => warning.teamName !== excludedName);
}

// Ad-hoc "<Real Team> STATS" (or bare "NO STATS") teams organizers created
// by hand, before/outside the noStatsSide substitute-team flow above, purely
// to log reps for a forfeited opponent's players — e.g. "Darkside STATS",
// "Chozen STATS". Per-league pages (e.g. player-stats) still show these rows
// intentionally, so this is NOT applied in computeGameStats/computeSeasonStats
// below — only the cross-league season leaderboard route filters them out
// (see seasons/leaderboard/route.js), since that's the only surface where
// stats attributed to a stand-in scrimmage team shouldn't count.
// (Implementation moved to noStatsTeams.js — pure and unit-tested — and
// re-exported here for existing importers.)
export { isNoStatsTeamName };

/**
 * Compute aggregated stats for a single game.
 */
export async function computeGameStats(gameId) {
    const game = await Game.findById(gameId).lean();
    if (!game) return null;

    const league = await League.findById(game.league).select("organization").lean();
    if (!league) return null;

    const { rosterMap, teamNamesByAB, playerInfoById } = await buildRosterMap(game, league.organization);
    const plays = await Play.find({ game: gameId }).sort({ createdAt: 1 }).lean();
    await backfillPlayerInfo(playerInfoById, plays);
    const importedRowsByGame = await loadImportedRowsByGame([game]);
    const attributed = aggregateStats(plays, rosterMap, teamNamesByAB, playerInfoById);
    const rawStats = appendImportedRows(attributed, importedRowsByGame[String(game._id)]);
    const stats = {
        passing: excludeNoStatsSide(rawStats.passing, game.noStatsSide, teamNamesByAB),
        receiving: excludeNoStatsSide(rawStats.receiving, game.noStatsSide, teamNamesByAB),
        rushing: excludeNoStatsSide(rawStats.rushing, game.noStatsSide, teamNamesByAB),
        defensive: excludeNoStatsSide(rawStats.defensive, game.noStatsSide, teamNamesByAB),
    };

    return {
        stats,
        game,
        teamNames: teamNamesByAB,
        unattributedPassesByTeam: excludeNoStatsTeamTally(attributed.unattributedPassesByTeam, game.noStatsSide, teamNamesByAB),
        warnings: excludeNoStatsWarnings(attributed.warnings, game.noStatsSide, teamNamesByAB),
    };
}

// The leaderboard route calls computeSeasonStats once per stat type
// (passing/receiving/rushing/defensive), all four arriving concurrently for
// the same leagueId — computeSeasonStats always returns all four categories
// anyway, so without coalescing that's 4x redundant DB work per request.
// This cache shares one computation across those calls and reuses it until
// the league's underlying data changes (see computeLeagueFingerprint): the
// Atlas link is bandwidth-bound, and pulling a busy league's plays costs
// ~10s, while the fingerprint check returns four tiny documents in <100ms.
//
// When a league does change, the previous result is served while the new
// one computes in the background (fingerprintCache's stale-while-
// revalidate) — blocking on it would time out callers (xFlag's leaderboard)
// during exactly the live games that keep changing it. Results lag by at
// most one recompute; the old fixed 10s TTL already accepted similar lag.
// Computed results are also saved to MongoDB, because the memory cache starts
// empty after every restart/deploy: a cold league otherwise has to pull all
// its raw plays / imported stat lines over the Atlas link (Fall 2010's twelve
// leagues: >20s, past xFlag's timeout), while its computed per-player rows
// are a fraction of that size. Bump STATS_CACHE_VERSION whenever the shape or
// meaning of computeSeasonStatsUncached's result changes.
const STATS_CACHE_COLLECTION = "statscaches";
// v2: imported (old-site) passing rows carry `legacy` and use the old site's
// % and QB rating formulas.
// v3: season results carry unattributedPassesByTeam (passes whose passer
// jersey didn't resolve to a roster player).
const STATS_CACHE_VERSION = 3;
const statsCachePersist = {
    async load(key) {
        const doc = await mongoose.connection.db
            .collection(STATS_CACHE_COLLECTION)
            .findOne({ _id: `v${STATS_CACHE_VERSION}:${key}` });
        return doc && { value: doc.value, fingerprint: doc.fingerprint, savedAt: doc.savedAt };
    },
    async save(key, value, fingerprint, savedAt) {
        await mongoose.connection.db
            .collection(STATS_CACHE_COLLECTION)
            .replaceOne({ _id: `v${STATS_CACHE_VERSION}:${key}` }, { value, fingerprint, savedAt }, { upsert: true });
    },
};

const seasonStatsCache = createFingerprintCache({
    // Player name/photo edits don't touch the fingerprinted collections, so
    // cap how long a result can live even when nothing else changed.
    maxAgeMs: 5 * 60 * 1000,
    maxEntries: 200,
    persist: statsCachePersist,
    onBackgroundError: (error, key) => console.error(`[statsAggregation] background refresh failed for ${key}:`, error),
});

// Imported old-site leagues (registered in the `legacyimports` collection by
// scripts/legacy/import-season.mjs) are frozen history: their games, stat
// lines and rosters don't change. Re-checking their fingerprint on every
// request cost two sequential Atlas round trips per league (x every league
// of a season on the leaderboard), so for them the fingerprint itself is
// memoized for a couple of minutes and results live a day — both
// stale-while-revalidate, so a request never waits on either once a league
// has been computed. The first request per process still checks the real
// fingerprint, so a persisted result from before a data fix is never trusted
// blindly; an admin edit to an imported league shows up within a few
// minutes (the fingerprint re-check notices it). Live leagues keep
// the per-request fingerprint check above. STATS_CACHE_VERSION bumps still
// invalidate both (same persisted keys).
const LEGACY_STATS_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const LEGACY_FINGERPRINT_TTL_MS = 2 * 60 * 1000;
const LEGACY_LEAGUE_IDS_TTL_MS = 10 * 60 * 1000;
const legacySeasonStatsCache = createFingerprintCache({
    maxAgeMs: LEGACY_STATS_MAX_AGE_MS,
    // ~40KB per league; an org has ~850 imported leagues.
    maxEntries: 500,
    persist: statsCachePersist,
    onBackgroundError: (error, key) => console.error(`[statsAggregation] legacy background refresh failed for ${key}:`, error),
});
const legacyFingerprints = createTtlMemo({
    ttlMs: LEGACY_FINGERPRINT_TTL_MS,
    maxEntries: 2000,
    onError: (error, key) => console.error(`[statsAggregation] legacy fingerprint refresh failed for ${key}:`, error),
});
const legacyLeagueIdSet = createTtlMemo({
    ttlMs: LEGACY_LEAGUE_IDS_TTL_MS,
    onError: (error) => console.error("[statsAggregation] legacy league id refresh failed:", error),
});

async function loadLegacyLeagueIds() {
    const rows = await mongoose.connection.db
        .collection("legacyimports")
        .find({ entity: "league" })
        .project({ _id: 0, docId: 1 })
        .toArray();
    return new Set(rows.map((r) => String(r.docId)));
}

/** True when `leagueId` was imported from an old site. Lookup failures count as "not legacy" (the always-correct live path). */
async function isLegacyLeague(leagueId) {
    try {
        const ids = await legacyLeagueIdSet.get("league", loadLegacyLeagueIds);
        return ids.has(String(leagueId));
    } catch (error) {
        console.error("[statsAggregation] legacy league lookup failed:", error);
        return false;
    }
}

// noStatsBothSides games (see start-no-stats-game/route.js) are excluded
// outright — neither side's plays should feed league/season player stats or
// the season leaderboard, unlike noStatsSide which only strips one side's
// rows via excludeNoStatsSide.
const seasonGameFilter = (leagueId) => ({ league: leagueId, gameType: { $ne: "practice" }, noStatsBothSides: { $ne: true } });

// Only the fields aggregateStats / resolvePlayerField / backfillPlayerInfo /
// loadImportedRowsByGame read. Fetching whole documents was the main cost of
// this function (bandwidth, not query time) — keep this list in sync if
// aggregateStats starts reading another Play or Game field.
const PLAY_STATS_FIELDS = [
    "game", "createdAt", "type", "activeTeam", "yards", "points", "safety",
    "passer", "receiver", "rusher", "defender", "flagPull",
    ...FROZEN_PLAYER_FIELDS,
].join(" ");
const GAME_STATS_FIELDS = "teamA.name teamB.name noStatsSide";

const toObjectId = (id) => new mongoose.Types.ObjectId(String(id));

/**
 * Cheap "has anything this league's stats depend on changed?" check: row
 * count + latest updatedAt for its games, their plays and imported stat
 * lines, and its teams' rosters (see dataFingerprint.js).
 */
async function computeLeagueFingerprint(leagueId, orgId) {
    const games = await fingerprintOf(Game, seasonGameFilter(toObjectId(leagueId)), { ids: { $push: "$_id" } });
    const gameIds = games.row?.ids || [];
    const [plays, imported, teams] = await Promise.all([
        fingerprintOf(Play, { game: { $in: gameIds } }),
        fingerprintOf(ImportedStatLine, { game: { $in: gameIds } }),
        fingerprintOf(Team, { organization: toObjectId(orgId), "leagues.league": toObjectId(leagueId) }),
    ]);
    return [games.part, plays.part, imported.part, teams.part].join("|");
}

async function computeSeasonStatsUncached(leagueId, orgId) {
    const games = await Game.find(seasonGameFilter(leagueId)).select(GAME_STATS_FIELDS).lean();
    if (!games.length) return { passing: [], receiving: [], rushing: [], defensive: [], unattributedPassesByTeam: {} };

    // Fetch every team roster referenced by this league's games in ONE query,
    // instead of one Team.find().populate() round-trip per game — the same
    // two teams usually play each other multiple times in a season, so the
    // previous per-game fetch multiplied Atlas round-trips by game count.
    const teamNames = new Set();
    for (const game of games) {
        teamNames.add(game.teamA.name);
        teamNames.add(game.teamB.name);
    }
    const gameIds = games.map((g) => g._id);
    // Plays, rosters and imported totals only depend on the game list — fetch
    // them concurrently rather than as three sequential Atlas round trips.
    const [allPlays, teams, importedTotals] = await Promise.all([
        Play.find({ game: { $in: gameIds } })
            .select(PLAY_STATS_FIELDS)
            .sort({ createdAt: 1 })
            .lean(),
        // Scoped to this league — see buildRosterMap's comment on why a
        // name-only match is unsafe once two different leagues can have
        // same-named teams.
        Team.find({
            organization: orgId,
            name: { $in: [...teamNames] },
            "leagues.league": leagueId,
        })
            .populate("players.player", "name photo")
            .lean(),
        loadImportedTotals(gameIds),
    ]);

    // Group plays by game and aggregate per game, then merge
    const playsByGame = {};
    for (const play of allPlays) {
        const gid = String(play.game);
        if (!playsByGame[gid]) playsByGame[gid] = [];
        playsByGame[gid].push(play);
    }

    const rosterByTeamName = {};
    const playerInfoById = {};
    for (const team of teams) {
        const map = {};
        for (const p of team.players || []) {
            const playerId = String(p.player?._id || p.player);
            const info = {
                playerId,
                playerName: p.player?.name || "",
                playerPhoto: p.player?.photo || "",
                jerseyNumber: p.jerseyNumber != null ? String(p.jerseyNumber) : "",
            };
            map[String(p.jerseyNumber)] = info;
            playerInfoById[playerId] = info;
        }
        rosterByTeamName[team.name] = map;
    }

    // See backfillPlayerInfo's doc comment — a player fully unassigned from
    // a team since these plays were recorded would otherwise vanish from
    // playerInfoById and get misattributed/dropped below.
    await backfillPlayerInfo(playerInfoById, allPlays);

    // Accumulated stats across games
    const mergedPassing = {};
    const mergedReceiving = {};
    const mergedRushing = {};
    const mergedDefensive = {};
    // Games-played is scoped per category — a player's rushing appearances
    // and defensive appearances aren't the same set of games, so each needs
    // its own tally (rushAvgPerGame/flagPullsPerGame must divide by games
    // where THAT category actually had a stat, not any game the player
    // touched in any of the other three categories).
    const rushingGamesByPlayer = {};
    const defensiveGamesByPlayer = {};
    let mergedUnattributedPasses = {};

    for (const game of games) {
        const gid = String(game._id);
        const gamePlays = playsByGame[gid] || [];
        if (gamePlays.length === 0) continue;

        const rosterMap = {
            A: rosterByTeamName[game.teamA.name] || {},
            B: rosterByTeamName[game.teamB.name] || {},
        };
        const teamNamesByAB = { A: game.teamA.name, B: game.teamB.name };
        const gameStats = aggregateStats(gamePlays, rosterMap, teamNamesByAB, playerInfoById);
        mergedUnattributedPasses = mergeUnattributedPasses(
            mergedUnattributedPasses,
            excludeNoStatsTeamTally(gameStats.unattributedPassesByTeam, game.noStatsSide, teamNamesByAB)
        );

        // Helper to merge rows — keyed by playerId|||teamName so each player's
        // stats remain isolated per team (fixes multi-team player aggregation bug).
        // `gamesByPlayer`, when passed, tracks games played for THIS category only.
        const mergeRows = (target, rows, fields, gamesByPlayer) => {
            for (const row of rows) {
                const key = `${row.playerId}|||${row.teamName}`;
                if (!target[key]) {
                    target[key] = { ...row };
                } else {
                    for (const f of fields) {
                        target[key][f] = (target[key][f] || 0) + (row[f] || 0);
                    }
                }
                if (gamesByPlayer) {
                    if (!gamesByPlayer[key]) gamesByPlayer[key] = new Set();
                    gamesByPlayer[key].add(gid);
                }
            }
        };

        mergeRows(mergedPassing, excludeNoStatsSide(gameStats.passing, game.noStatsSide, teamNamesByAB), ["atts", "comp", "yards", "tds", "pat", "ints", "sacks", "safety"]);
        mergeRows(mergedReceiving, excludeNoStatsSide(gameStats.receiving, game.noStatsSide, teamNamesByAB), ["receptions", "yards", "tds", "pat"]);
        mergeRows(mergedRushing, excludeNoStatsSide(gameStats.rushing, game.noStatsSide, teamNamesByAB), ["atts", "yards", "tds", "pat"], rushingGamesByPlayer);
        mergeRows(mergedDefensive, excludeNoStatsSide(gameStats.defensive, game.noStatsSide, teamNamesByAB), ["dint", "dintTD", "dtd", "dpat", "dsacks", "dsafety", "fumbles", "flagPulls"], defensiveGamesByPlayer);
    }

    // Imported lines arrive already summed per player-team (loadImportedTotals)
    // — fold them in the same way, unioning their game ids into games-played.
    const mergeTotals = (target, entries, fields, gamesByPlayer) => {
        for (const { key, row, gameIds: rowGameIds } of entries) {
            if (!target[key]) {
                target[key] = { ...row };
            } else {
                for (const f of fields) {
                    target[key][f] = (target[key][f] || 0) + (row[f] || 0);
                }
                // Mixed with live-play stats: FlagMag's own formulas apply.
                target[key].legacy = Boolean(target[key].legacy && row.legacy);
            }
            if (gamesByPlayer) {
                if (!gamesByPlayer[key]) gamesByPlayer[key] = new Set();
                for (const gid of rowGameIds) gamesByPlayer[key].add(gid);
            }
        }
    };
    mergeTotals(mergedPassing, importedTotals.passing, IMPORTED_CATEGORY_FIELDS.passing);
    mergeTotals(mergedReceiving, importedTotals.receiving, IMPORTED_CATEGORY_FIELDS.receiving);
    mergeTotals(mergedRushing, importedTotals.rushing, IMPORTED_CATEGORY_FIELDS.rushing, rushingGamesByPlayer);
    mergeTotals(mergedDefensive, importedTotals.defensive, IMPORTED_CATEGORY_FIELDS.defensive, defensiveGamesByPlayer);

    // Recalculate derived fields
    // Legacy (old-site-only) rows use the old site's % and rating formulas.
    const passingRows = Object.values(mergedPassing).map((p) => ({
        ...p,
        ...passingDerived(p, p.legacy === true),
    }));

    const receivingRows = Object.values(mergedReceiving).map((r) => {
        const ypr = r.receptions > 0 ? (r.yards / r.receptions).toFixed(1) : "0.0";
        return { ...r, ypr: parseFloat(ypr) };
    });

    const rushingRows = Object.values(mergedRushing).map((r) => {
        const key = `${r.playerId}|||${r.teamName}`;
        const ypc = r.atts > 0 ? (r.yards / r.atts).toFixed(1) : "0.0";
        const gp = rushingGamesByPlayer[key]?.size || 1;
        const rushAvgPerGame = (r.yards / gp).toFixed(1);
        return { ...r, ypc: parseFloat(ypc), gamesPlayed: gp, rushAvgPerGame: parseFloat(rushAvgPerGame) };
    });

    const defensiveRows = Object.values(mergedDefensive).map((d) => {
        const key = `${d.playerId}|||${d.teamName}`;
        const gp = defensiveGamesByPlayer[key]?.size || 1;
        const fpPerGame = (d.flagPulls / gp).toFixed(1);
        const impact = (d.dint || 0) + (d.dsacks || 0);
        return { ...d, gamesPlayed: gp, flagPullsPerGame: parseFloat(fpPerGame), defImpact: impact };
    });

    return {
        passing: passingRows,
        receiving: receivingRows,
        rushing: rushingRows,
        defensive: defensiveRows,
        unattributedPassesByTeam: mergedUnattributedPasses,
    };
}

/**
 * Same as computeSeasonStatsUncached, but coalesces concurrent calls for the
 * same league (the leaderboard fires 4 requests, one per stat type, that all
 * need the same data) and reuses the result until the league's data changes.
 * The returned rows are shared across callers — copy before modifying.
 */
export async function computeSeasonStats(leagueId, orgId) {
    const key = `${leagueId}|${orgId}`;
    const compute = () => computeSeasonStatsUncached(leagueId, orgId);
    if (await isLegacyLeague(leagueId)) {
        return legacySeasonStatsCache.get(key, {
            fingerprint: () => legacyFingerprints.get(key, () => computeLeagueFingerprint(leagueId, orgId)),
            compute,
        });
    }
    return seasonStatsCache.get(key, {
        fingerprint: () => computeLeagueFingerprint(leagueId, orgId),
        compute,
    });
}

// ---------------------------------------------------------------------------
// Helpers for "All Players" view — merge per-player-per-team rows into one
// row per player, recalculating derived fields from the raw totals.
// ---------------------------------------------------------------------------

const RAW_FIELDS = {
    passing:   ["atts", "comp", "yards", "tds", "pat", "ints", "sacks", "safety"],
    receiving: ["receptions", "yards", "tds", "pat"],
    rushing:   ["atts", "yards", "tds", "pat", "gamesPlayed"],
    defensive: ["dint", "dintTD", "dtd", "dpat", "dsacks", "dsafety", "fumbles", "flagPulls", "gamesPlayed"],
};

function recalcDerivedFields(p, statType) {
    if (statType === "passing") {
        return { ...p, ...passingDerived(p, p.legacy === true) };
    }
    if (statType === "receiving") {
        const ypr = (p.receptions || 0) > 0 ? (p.yards / p.receptions).toFixed(1) : "0.0";
        return { ...p, ypr: parseFloat(ypr) };
    }
    if (statType === "rushing") {
        const ypc = (p.atts || 0) > 0 ? (p.yards / p.atts).toFixed(1) : "0.0";
        const gp = p.gamesPlayed || 1;
        const rushAvgPerGame = (p.yards / gp).toFixed(1);
        return { ...p, ypc: parseFloat(ypc), rushAvgPerGame: parseFloat(rushAvgPerGame) };
    }
    if (statType === "defensive") {
        const gp = p.gamesPlayed || 1;
        const fpPerGame = ((p.flagPulls || 0) / gp).toFixed(1);
        const impact = (p.dint || 0) + (p.dsacks || 0);
        return { ...p, flagPullsPerGame: parseFloat(fpPerGame), defImpact: impact };
    }
    return p;
}

/**
 * Merge per-player-per-team rows (from computeSeasonStats) into one row per
 * player for the "All Players" view. Raw totals are summed and derived fields
 * (pct, ypc, rate, etc.) are recalculated from the combined totals.
 *
 * Players who appear on multiple teams will show all team names joined with " / ".
 */
export function mergeStatRowsByPlayer(rows, statType) {
    const rawFields = RAW_FIELDS[statType] || [];
    const merged = {};

    for (const row of rows) {
        if (!merged[row.playerId]) {
            merged[row.playerId] = {
                ...row,
                _teamNames: new Set([row.teamName]),
            };
        } else {
            merged[row.playerId]._teamNames.add(row.teamName);
            for (const f of rawFields) {
                merged[row.playerId][f] = (merged[row.playerId][f] || 0) + (row[f] || 0);
            }
            merged[row.playerId].legacy = Boolean(merged[row.playerId].legacy && row.legacy);
        }
    }

    return Object.values(merged).map((p) => {
        const teamNames = [...p._teamNames];
        delete p._teamNames;
        p.teamName = teamNames.join(" / ");
        return recalcDerivedFields(p, statType);
    });
}
