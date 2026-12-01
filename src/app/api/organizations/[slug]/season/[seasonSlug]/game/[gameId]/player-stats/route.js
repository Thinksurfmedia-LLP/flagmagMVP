import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import GameStat from "@/models/GameStat";
import { exactRegex } from "@/lib/searchRegex";
import { parseStatType } from "@/lib/statType";

export async function GET(request, { params }) {
    try {
        await dbConnect();
        const { gameId } = await params;
        const { searchParams } = new URL(request.url);
        const team = searchParams.get("team") || "";
        const parsedStat = parseStatType(searchParams.get("statType"));
        if (parsedStat.error) return NextResponse.json({ error: parsedStat.error }, { status: 400 });
        const { statType } = parsedStat;

        const filter = { game: gameId, statType };
        // Exact team name, escaped — this route is public, and the raw
        // value used to be spliced into a RegExp (500 on "(", ReDoS risk).
        const teamRe = exactRegex(team);
        if (teamRe) filter.teamName = teamRe;

        const stats = await GameStat.find(filter)
            .populate("player", "name photo presentTeam")
            .lean();

        const rows = stats.map((s) => ({
            _id: s.player?._id?.toString() || s._id.toString(),
            name: s.player?.name || "Unknown",
            photo: s.player?.photo || "/assets/images/player-placeholder.svg",
            teamLogo: s.player?.presentTeam?.logo || "/assets/images/t-logo.jpg",
            teamName: s.teamName || s.player?.presentTeam?.name || "",
            rate: s.rate,
            atts: s.atts,
            comp: s.comp,
            tds: s.tds,
            pct: s.pct,
            xp2: s.xp2,
            yards: s.yards,
            ten: s.ten,
            twenty: s.twenty,
            forty: s.forty,
            ints: s.ints,
            intOpen: s.intOpen,
            intXp: s.intXp,
        }));

        return NextResponse.json({ players: rows });
    } catch (error) {
        console.error("Error fetching player stats:", error);
        return NextResponse.json({ error: "Failed to fetch player stats" }, { status: 500 });
    }
}
