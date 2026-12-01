// Pure rules for a player's game history, grouped by the team the player
// actually played for in each game (lib/playerMerge.js does the database
// reads). CommonJS so it runs under `node --test`.

const { seasonSortKey } = require("./seasonOrder");

const UNATTRIBUTED_TEAM = "Unattributed";

// When a game shows up in several sources, the more specific source wins:
// imported stat lines name the side, GameStat names the team, plays only imply it.
const SOURCE_PRIORITY = { line: 0, stat: 1, play: 2 };

// Passer/receiver/rusher are on the team with the ball (activeTeam);
// defender/flag pull are on the other side.
const OFFENSE_FIELDS = ["passerPlayer", "receiverPlayer", "rusherPlayer"];
const DEFENSE_FIELDS = ["defenderPlayer", "flagPullPlayer"];

/** @param {{ teamA?: { name?: string }, teamB?: { name?: string } } | null | undefined} game @param {unknown} side */
function teamForSide(game, side) {
    if (side === "A") return game?.teamA?.name || "";
    if (side === "B") return game?.teamB?.name || "";
    return "";
}

/** The side opposite `side`, or "" when `side` is not A or B. */
function otherSide(side) {
    if (side === "A") return "B";
    if (side === "B") return "A";
    return "";
}

/**
 * Team a player was on for one play. Offense uses the team name recorded on
 * the play; defense resolves the opposite side from the game.
 * @param {{ field: string, activeTeam?: string, teamName?: string }} play
 * @param {object | null | undefined} game
 * @returns {string}
 */
function teamForPlayField(play, game) {
    if (OFFENSE_FIELDS.includes(play.field)) return play.teamName || teamForSide(game, play.activeTeam);
    if (DEFENSE_FIELDS.includes(play.field)) return teamForSide(game, otherSide(play.activeTeam));
    return "";
}

/** @param {object | null | undefined} game @returns {string} */
function leagueIdOf(game) {
    return game?.league ? String(game.league) : "";
}

/**
 * One (player, game) appearance from an imported stat line.
 * @param {{ player: unknown, game: unknown, league: unknown, side: unknown }} line
 * @param {object | null | undefined} game
 */
function lineAppearance(line, game) {
    return {
        playerId: String(line.player),
        gameId: String(line.game),
        leagueId: line.league ? String(line.league) : leagueIdOf(game),
        team: teamForSide(game, line.side),
        source: "line",
    };
}

/**
 * One (player, game) appearance from a GameStat record.
 * @param {{ player: unknown, game: unknown, teamName?: string }} stat
 * @param {object | null | undefined} game
 */
function gameStatAppearance(stat, game) {
    return {
        playerId: String(stat.player),
        gameId: String(stat.game),
        leagueId: leagueIdOf(game),
        team: stat.teamName || "",
        source: "stat",
    };
}

/**
 * One (player, game) appearance from a play, where `play.field` names the
 * frozen player field the player was recorded under.
 * @param {{ player: unknown, game: unknown, field: string, activeTeam?: string, teamName?: string }} play
 * @param {object | null | undefined} game
 */
function playAppearance(play, game) {
    return {
        playerId: String(play.player),
        gameId: String(play.game),
        leagueId: leagueIdOf(game),
        team: teamForPlayField(play, game),
        source: "play",
    };
}

/**
 * Pick the team and league for one player's game from all of its appearances.
 * @param {Array<{ team: string, leagueId: string, source: string }>} appearances
 * @returns {{ team: string, leagueId: string }}
 */
function resolveGame(appearances) {
    const ordered = [...appearances].sort((a, b) => SOURCE_PRIORITY[a.source] - SOURCE_PRIORITY[b.source]);
    return {
        team: ordered.find((a) => a.team)?.team || UNATTRIBUTED_TEAM,
        leagueId: ordered.find((a) => a.leagueId)?.leagueId || "",
    };
}

/**
 * League display fields. `location` is the League's location, or its
 * locations joined when that is empty.
 * @param {{ name?: string, location?: string, locations?: string[], season?: { name?: string } } | null | undefined} league
 * @returns {{ leagueName: string, location: string, seasonName: string }}
 */
function describeLeague(league) {
    return {
        leagueName: league?.name || "",
        location: league?.location || (league?.locations || []).filter(Boolean).join(", "),
        seasonName: league?.season?.name || "",
    };
}

/**
 * Group appearances into one row per player, league and team. A game counts
 * once per player, even when it appears in several sources.
 * @param {Array<{ playerId: string, gameId: string, leagueId: string, team: string, source: string }>} appearances
 * @param {Map<string, { leagueName: string, location: string, seasonName: string }>} leagueInfoById
 * @returns {Map<string, Array<{ teamName: string, leagueName: string, location: string, seasonName: string, gamesCount: number, gameIds: string[] }>>}
 */
function buildPlayerRows(appearances, leagueInfoById) {
    const gamesByPlayer = new Map();
    for (const appearance of appearances) {
        if (!gamesByPlayer.has(appearance.playerId)) gamesByPlayer.set(appearance.playerId, new Map());
        const games = gamesByPlayer.get(appearance.playerId);
        if (!games.has(appearance.gameId)) games.set(appearance.gameId, []);
        games.get(appearance.gameId).push(appearance);
    }

    const rowsByPlayer = new Map();
    for (const [playerId, games] of gamesByPlayer) {
        const rows = new Map();
        for (const [gameId, gameAppearances] of games) {
            const { team, leagueId } = resolveGame(gameAppearances);
            const key = `${leagueId}|${team}`;
            if (!rows.has(key)) {
                rows.set(key, {
                    teamName: team,
                    ...(leagueInfoById.get(leagueId) || describeLeague(null)),
                    gamesCount: 0,
                    gameIds: [],
                });
            }
            const row = rows.get(key);
            row.gamesCount += 1;
            row.gameIds.push(gameId);
        }
        rowsByPlayer.set(playerId, [...rows.values()]);
    }
    return rowsByPlayer;
}

/**
 * Chronological, then by team and league. Unattributed rows always come last,
 * so the latest team is never a row we could not place.
 * @template T
 * @param {T[]} rows
 * @returns {T[]}
 */
function sortHistoryRows(rows) {
    const isUnattributed = (row) => row.teamName === UNATTRIBUTED_TEAM;
    return [...rows].sort((a, b) =>
        Number(isUnattributed(a)) - Number(isUnattributed(b))
        || seasonSortKey(a.seasonName) - seasonSortKey(b.seasonName)
        || a.teamName.localeCompare(b.teamName)
        || a.leagueName.localeCompare(b.leagueName));
}

/**
 * The summary the UI shows for one player.
 * @param {ReturnType<typeof sortHistoryRows>} rows
 * @param {number} limit
 */
function summarizeHistory(rows, limit) {
    const sorted = sortHistoryRows(rows);
    return {
        games: sorted.reduce((sum, row) => sum + row.gamesCount, 0),
        rows: sorted.slice(0, limit),
        more: Math.max(0, sorted.length - limit),
        // The last attributed row; null when every game is unattributed.
        latest: [...sorted].reverse().find((row) => row.teamName !== UNATTRIBUTED_TEAM) || null,
    };
}

module.exports = {
    UNATTRIBUTED_TEAM,
    teamForSide,
    teamForPlayField,
    lineAppearance,
    gameStatAppearance,
    playAppearance,
    resolveGame,
    describeLeague,
    buildPlayerRows,
    sortHistoryRows,
    summarizeHistory,
};
