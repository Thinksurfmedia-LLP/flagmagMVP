// READ-ONLY report: plays that record a passer jersey number but have no
// resolved passerPlayer (the jersey didn't match a roster player when the play
// was saved). Such completions/incompletions still count toward team passing
// totals but are not credited to any player.
//
// This script never writes. Fixing is an organizer decision (correct the
// passer number on the play, or add the missing player to the roster).
//
// Usage: node scripts/find-unattributed-passes.mjs [--json]

import mongoose from "mongoose";
import { readFileSync } from "fs";
import { resolve } from "path";

try {
    const lines = readFileSync(resolve(process.cwd(), ".env"), "utf8").split("\n");
    for (const line of lines) {
        const m = line.match(/^\s*([^#=\s][^=]*?)\s*=\s*(.*)\s*$/);
        if (m) { const k = m[1], v = m[2].replace(/^["']|["']$/g, ""); if (!process.env[k]) process.env[k] = v; }
    }
} catch { /**/ }

if (!process.env.MONGODB_URI) {
    console.error("MONGODB_URI is not set");
    process.exit(1);
}

const asJson = process.argv.includes("--json");

await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
try {
    const db = mongoose.connection.db;
    const grouped = await db.collection("plays").aggregate([
        { $match: { passer: { $nin: ["", null] }, passerPlayer: null } },
        { $lookup: { from: "games", localField: "game", foreignField: "_id", as: "g" } },
        { $unwind: { path: "$g", preserveNullAndEmptyArrays: true } },
        { $group: { _id: { league: "$g.league", type: "$type" }, count: { $sum: 1 } } },
    ]).toArray();

    const leagueIds = [...new Set(grouped.map((r) => r._id.league).filter(Boolean).map(String))];
    const leagues = await db.collection("leagues")
        .find({ _id: { $in: leagueIds.map((id) => new mongoose.Types.ObjectId(id)) } }, { projection: { name: 1 } })
        .toArray();
    const leagueName = new Map(leagues.map((l) => [String(l._id), l.name]));

    const byLeague = new Map();
    for (const row of grouped) {
        const key = row._id.league ? String(row._id.league) : "(no game/league)";
        const entry = byLeague.get(key) || { leagueId: row._id.league ? key : null, league: leagueName.get(key) || "(unknown)", total: 0, byType: {} };
        entry.total += row.count;
        entry.byType[row._id.type || "(none)"] = (entry.byType[row._id.type || "(none)"] || 0) + row.count;
        byLeague.set(key, entry);
    }
    const report = [...byLeague.values()].sort((x, y) => y.total - x.total);
    const grandTotal = report.reduce((sum, r) => sum + r.total, 0);

    if (asJson) {
        console.log(JSON.stringify({ grandTotal, leagues: report }, null, 2));
    } else {
        console.log(`Plays with passer set but no passerPlayer: ${grandTotal}`);
        for (const r of report) {
            const types = Object.entries(r.byType).map(([t, c]) => `${t}=${c}`).join(", ");
            console.log(`- ${r.league} (${r.leagueId || "-"}): ${r.total} [${types}]`);
        }
    }
} finally {
    await mongoose.disconnect();
}
