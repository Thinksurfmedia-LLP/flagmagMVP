import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import Organization from "@/models/Organization";
import League from "@/models/League";
import { computeSeasonStats, isNoStatsTeamName } from "@/lib/statsAggregation";
import { passingDerived } from "@/lib/importedStats";
import { parseLeagueFilters, parseSeasonIds, buildLeagueQuery, excludePlayoffLeagues } from "@/lib/leagueFilters";
import { parseStatType } from "@/lib/statType";
import { mergeLeaderboardRows, parseSplitLeagues } from "@/lib/leaderboardRows";

/**
 * GET /api/organizations/[slug]/seasons/leaderboard?seasons=id1,id2&statType=passing&location=...&category=...&splitLeagues=1
 *
 * Aggregates player stats across the leagues belonging to the given season IDs.
 * Optional location (matches League.location or League.locations) and category
 * narrow which leagues are included. splitLeagues=1 returns one row per
 * player-team-league instead of merging a team's leagues into a single row.
 */
export async function GET(request, { params }) {
    try {
        await dbConnect();
        const { slug } = await params;
        const { searchParams } = new URL(request.url);
        const seasonIds = parseSeasonIds(searchParams.get("seasons"));
        const parsedStat = parseStatType(searchParams.get("statType"));
        if (parsedStat.error) return NextResponse.json({ error: parsedStat.error }, { status: 400 });
        const { statType } = parsedStat;

        const parsed = parseLeagueFilters({
            location: searchParams.get("location"),
            category: searchParams.get("category"),
        });
        if (parsed.error) return NextResponse.json({ error: parsed.error }, { status: 400 });

        const org = await Organization.findOne({ slug }).select("_id").lean();
        if (!org) return NextResponse.json({ players: [] });

        if (seasonIds.length === 0) return NextResponse.json({ players: [] });

        // Find all leagues in these seasons for this org, narrowed by filters
        const leagues = await League.find(
            buildLeagueQuery({ organizationId: org._id, seasonIds, ...parsed.filters })
        ).select("_id leagueType name").lean();

        if (leagues.length === 0) return NextResponse.json({ players: [] });

        // Season leaderboard is regular-season only — playoffs (including
        // combined brackets like "CASH COUNTIES XXIII") don't count toward it.
        const regularSeasonLeagues = excludePlayoffLeagues(leagues);
        if (regularSeasonLeagues.length === 0) return NextResponse.json({ players: [] });

        // Leagues are independent — compute them concurrently instead of one
        // at a time, since each involves several DB round-trips.
        const perLeagueStats = await Promise.all(
            regularSeasonLeagues.map((league) => computeSeasonStats(league._id, org._id))
        );

        // Ad-hoc "<Team> STATS" scrimmage rosters (see isNoStatsTeamName)
        // still show on the per-league player-stats page — only the
        // cross-league season leaderboard excludes them.
        //
        // By default a player-team entered in two leagues of the season merges
        // into one row; ?splitLeagues=1 keeps one row per league instead.
        const rows = mergeLeaderboardRows(
            perLeagueStats.map((stats, i) => ({
                leagueName: regularSeasonLeagues[i].name || "",
                rows: stats[statType] || [],
            })),
            {
                splitLeagues: parseSplitLeagues(searchParams.get("splitLeagues")),
                skipRow: (row) => isNoStatsTeamName(row.teamName),
            }
        );

        // Recalculate derived fields below.
        // No seed number here — this leaderboard is regular-season only, and
        // seeds are a playoffs concept; showing one next to a team's name on
        // a regular-season table implies playoff stats fed the row, which
        // they don't. (Per-league pages that do include playoffs still show it.)
        if (statType === "passing") {
            // Old-site (imported) rows keep the old site's % and rating formulas.
            for (const p of rows) Object.assign(p, passingDerived(p, p.legacy === true));
        } else if (statType === "receiving") {
            for (const r of rows) {
                r.ypr = r.receptions > 0 ? parseFloat((r.yards / r.receptions).toFixed(1)) : 0;
            }
        } else if (statType === "rushing") {
            for (const r of rows) {
                r.ypc = r.atts > 0 ? parseFloat((r.yards / r.atts).toFixed(1)) : 0;
                const gp = r.gamesPlayed || 1;
                r.rushAvgPerGame = parseFloat((r.yards / gp).toFixed(1));
            }
        } else if (statType === "defensive") {
            for (const d of rows) {
                const gp = d.gamesPlayed || 1;
                d.flagPullsPerGame = parseFloat(((d.flagPulls || 0) / gp).toFixed(1));
                d.defImpact = (d.dint || 0) + (d.dsacks || 0);
            }
        }

        return NextResponse.json({ players: rows });
    } catch (error) {
        console.error("Season leaderboard error:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
