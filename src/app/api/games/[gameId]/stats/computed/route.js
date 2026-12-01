import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import { computeGameStats } from "@/lib/statsAggregation";
import { parseStatType } from "@/lib/statType";

/**
 * GET /api/games/[gameId]/stats/computed?statType=passing&team=TeamName
 *
 * Returns aggregated player stats computed from play-by-play data.
 * statType: passing | receiving | rushing | defensive (default: passing)
 * team: optional team name filter
 */
export async function GET(request, { params }) {
    try {
        await dbConnect();
        const { gameId } = await params;
        const { searchParams } = new URL(request.url);
        const parsedStat = parseStatType(searchParams.get("statType"));
        if (parsedStat.error) return NextResponse.json({ error: parsedStat.error }, { status: 400 });
        const { statType } = parsedStat;
        const teamFilter = searchParams.get("team") || "";

        const result = await computeGameStats(gameId);
        if (!result) {
            return NextResponse.json({ players: [] });
        }

        let rows = result.stats[statType] || [];

        if (teamFilter) {
            const lower = teamFilter.toLowerCase();
            rows = rows.filter((r) => r.teamName.toLowerCase().includes(lower));
        }

        return NextResponse.json({ players: rows });
    } catch (error) {
        console.error("Error computing game stats:", error);
        return NextResponse.json({ error: "Failed to compute stats" }, { status: 500 });
    }
}
