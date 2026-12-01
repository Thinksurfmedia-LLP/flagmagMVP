import { NextResponse } from "next/server";
import mongoose from "mongoose";
import dbConnect from "@/lib/dbConnect";
import Organization from "@/models/Organization";
import League from "@/models/League";
import Season from "@/models/Season";
import Game from "@/models/Game";
import Schedule from "@/models/Schedule";
import Team from "@/models/Team";
import { enrichGamesWithTeams } from "@/lib/gameTeams";
import { createFingerprintCache } from "@/lib/fingerprintCache";
import { fingerprintOf } from "@/lib/dataFingerprint";
import { parseGameListQuery, applyGameListQuery, gameListFindOptions } from "@/lib/gameListQuery";
import { normalizeCategoryParam, leagueCategoryFilter, gamesInCategory } from "@/lib/categoryFilter";

// Every game an org has ever had is ~3.5k documents for XFlagFootball, and
// pulling them over the Atlas link takes ~25s — so the full, enriched list
// is cached per org and reused until any of the collections it's built from
// changes (stale-while-revalidate; see fingerprintCache.js).
const orgGamesCache = createFingerprintCache({
    // Safety net for edits the fingerprint can't see (e.g. a raw DB write).
    // Every expiry rebuilds all ~21k games (~16MB over Atlas, ~8-10s) even
    // when nothing changed, slowing every other request while it runs — so
    // this is 30 minutes rather than 5; real changes are caught by the
    // fingerprint on every request regardless.
    maxAgeMs: 30 * 60 * 1000,
    maxEntries: 50,
    onBackgroundError: (error, key) => console.error(`[org games] background refresh failed for ${key}:`, error),
});

// Count + latest updatedAt of everything the response is built from:
// leagues, their games, schedules (section names), teams (logos/seeds), seasons.
async function computeOrgGamesFingerprint(orgId) {
    const leagues = await fingerprintOf(League, { organization: orgId }, { ids: { $push: "$_id" } });
    const leagueIds = leagues.row?.ids || [];
    const parts = await Promise.all([
        fingerprintOf(Game, { league: { $in: leagueIds }, gameType: { $ne: "practice" } }),
        fingerprintOf(Schedule, { organization: orgId }),
        fingerprintOf(Team, { organization: orgId }),
        fingerprintOf(Season, { organization: orgId }),
    ]);
    return [leagues.part, ...parts.map((p) => p.part)].join("|");
}

/**
 * Every non-practice game for the org (optionally only `onlyLeagueIds`),
 * ascending by date/time, enriched with league, season, section and team info.
 * `find` (from gameListFindOptions) narrows/orders/limits the game query.
 */
async function buildOrgGames(orgId, onlyLeagueIds = null, find = { filter: {}, sort: { date: 1, time: 1 }, limit: null }) {
    const leagueFilter = { organization: orgId };
    if (onlyLeagueIds) leagueFilter._id = { $in: onlyLeagueIds };

    // Fetch leagues and schedules in parallel
    const [leagues, schedules] = await Promise.all([
        League.find(leagueFilter).select("_id name category leagueType season").lean(),
        Schedule.find(onlyLeagueIds ? { organization: orgId, leagueId: { $in: onlyLeagueIds } } : { organization: orgId })
            .select("weeks.name weeks.games.gameRef")
            .lean(),
    ]);
    if (!leagues.length) return [];

    // A league name can now recur across seasons (e.g. "Chino" every
    // summer), so the mobile app's game filters need the season to
    // actually disambiguate which "Chino" a game belongs to — same
    // reasoning as the admin Leagues/Schedules season columns/filters.
    const seasonIds = [...new Set(leagues.map((l) => l.season).filter(Boolean).map(String))];
    const seasons = seasonIds.length
        ? await Season.find({ _id: { $in: seasonIds } }).select("name").lean()
        : [];
    const seasonNameById = Object.fromEntries(seasons.map((s) => [String(s._id), s.name]));

    // Build gameRef → sectionName map from Schedule weeks (source of truth)
    const gameRefSectionMap = {};
    schedules.forEach((schedule) => {
        (schedule.weeks || []).forEach((week) => {
            const sectionName = week.name || "";
            (week.games || []).forEach((g) => {
                if (g.gameRef) gameRefSectionMap[String(g.gameRef)] = sectionName;
            });
        });
    });

    const leagueMap = Object.fromEntries(leagues.map((l) => [String(l._id), l]));

    // Single query for all games across all leagues (exclude practice games)
    const gameQuery = Game.find({ ...find.filter, league: { $in: leagues.map((l) => l._id) }, gameType: { $ne: "practice" } })
        .sort(find.sort);
    if (find.limit) gameQuery.limit(find.limit);
    const games = await gameQuery.lean();

    // Latest team logos and (playoffs leagues only) each team's seed
    // number, resolved by teamId / league — never by name org-wide, since
    // two leagues can each have their own same-named team.
    const withTeams = await enrichGamesWithTeams(games, orgId, {
        isPlayoffs: (game) => leagueMap[String(game.league)]?.leagueType === "playoffs",
    });

    // Enrich with league info and schedule-derived sectionName.
    return withTeams.map((game) => {
        const league = leagueMap[String(game.league)];
        const sectionName = gameRefSectionMap[String(game._id)] ?? game.sectionName ?? "";
        return {
            ...game,
            sectionName,
            leagueName: league?.name || "",
            leagueCategory: league?.category || "",
            leagueType: league?.leagueType || "league",
            seasonName: league?.season ? seasonNameById[String(league.season)] || "" : "",
        };
    });
}

// League ids for ?season=<id>|default, or null for "no season filter" (no
// param, or no default season set — callers then get every league).
async function resolveSeasonLeagueIds(orgId, season, category) {
    if (!season) return null;
    let seasonId = null;
    if (season === "default") {
        seasonId = (await Season.findOne({ organization: orgId, isDefault: true }).select("_id").lean())?._id ?? null;
        if (!seasonId) return null;
    } else if (mongoose.isValidObjectId(season)) {
        seasonId = season;
    } else {
        return [];
    }
    return League.distinct("_id", { organization: orgId, season: seasonId, ...leagueCategoryFilter(category) });
}

/**
 * The ?season= (and ?category=) slice of the org's games, or null when the
 * season filter doesn't apply (?season=default with no default season set).
 */
async function buildSeasonGames(orgId, query, category) {
    const seasonLeagueIds = await resolveSeasonLeagueIds(orgId, query.season, category);
    if (!seasonLeagueIds) return null;
    if (seasonLeagueIds.length === 0) return [];
    return buildOrgGames(orgId, seasonLeagueIds, gameListFindOptions(query));
}

// GET /api/organizations/[slug]/games
// Returns all games across every league for this org in a single round-trip.
// Replaces the N sequential /api/seasons/[id]/games calls the mobile app was making.
// Optional narrowing (see gameListQuery.js):
//   ?status=upcoming|in_progress|completed|cancelled
//   ?season=<seasonId>|default   only that season's leagues
//   ?order=desc                  newest first (default: oldest first)
//   ?limit=N                     at most N games, applied after the above
//   ?category=<text>             only games whose league category matches
//                                (case-insensitive, whole value; combines with season)
export async function GET(request, { params }) {
    try {
        await dbConnect();
        const { slug } = await params;
        const { searchParams } = new URL(request.url);
        const query = parseGameListQuery(searchParams);
        const category = normalizeCategoryParam(searchParams.get("category"));

        const org = await Organization.findOne({ slug }).select("_id").lean();
        if (!org) {
            return NextResponse.json({ success: false, error: "Organization not found" }, { status: 404 });
        }

        const cacheKey = String(org._id);
        // Not a season id → no leagues, without touching the DB again.
        if (query.season && query.season !== "default" && !mongoose.isValidObjectId(query.season)) {
            return NextResponse.json({ success: true, count: 0, data: [] });
        }

        // A season slice (e.g. xFlag's results ticker on every page) is
        // queried straight from the DB with status/order/limit applied there.
        // It must never go through the full-org cache: since the legacy
        // imports that's ~21k games (~13MB), and every rebuild (server start,
        // any data change, every maxAgeMs) saturates the Atlas link for
        // minutes, timing out every other request meanwhile.
        if (query.season) {
            // Not cached: a cache keyed on the org-wide fingerprint re-checked
            // all ~21k games on every request (this runs on every xFlag page)
            // and was invalidated by any edit anywhere in the org. A season
            // slice is a few hundred games and always fresh this way.
            // null: ?season=default with no default season → every game, below.
            const slice = await buildSeasonGames(org._id, query, category);
            if (slice) return NextResponse.json({ success: true, count: slice.length, data: slice });
        }

        const games = await orgGamesCache.get(cacheKey, {
            fingerprint: () => computeOrgGamesFingerprint(org._id),
            compute: () => buildOrgGames(org._id),
        });
        const data = applyGameListQuery(gamesInCategory(games, category), query, null);
        return NextResponse.json({ success: true, count: data.length, data });
    } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}
