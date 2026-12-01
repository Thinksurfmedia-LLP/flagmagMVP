import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import Organization from "@/models/Organization";
import League from "@/models/League";
import { parseSeasonIds, collectLeagueLocations, excludePlayoffLeagues } from "@/lib/leagueFilters";

/**
 * GET /api/organizations/[slug]/seasons/locations?seasons=id1,id2
 *
 * Read-only. Returns the distinct locations (League.location and
 * League.locations) of the org's leagues in the given seasons.
 */
export async function GET(request, { params }) {
    try {
        await dbConnect();
        const { slug } = await params;
        const { searchParams } = new URL(request.url);
        const seasonIds = parseSeasonIds(searchParams.get("seasons"));

        const org = await Organization.findOne({ slug }).select("_id").lean();
        if (!org || seasonIds.length === 0) return NextResponse.json({ locations: [] });

        const leagues = await League.find({
            organization: org._id,
            season: { $in: seasonIds },
        }).select("location locations leagueType").lean();

        // Same regular-season scope as the leaderboard, so every picker entry matches something.
        return NextResponse.json({ locations: collectLeagueLocations(excludePlayoffLeagues(leagues)) });
    } catch (error) {
        console.error("Season locations error:", error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
