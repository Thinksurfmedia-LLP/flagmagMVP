import { NextResponse } from "next/server";
import mongoose from "mongoose";
import dbConnect from "@/lib/dbConnect";
import Player from "@/models/Player";
import { requireAnyPermission, hasRole } from "@/lib/apiAuth";
import { refreshPlayerStatsDisplay } from "@/lib/playerStatsRefresh";
import { validatePlayerName, duplicateNameMessage } from "@/lib/playerIdentity";
import { removeNewPerson } from "@/lib/newPersonRemoval";

// PATCH /api/players/:id/identity  { firstName, lastName }
// Admin only. Renames any player record (e.g. the merge target). Only the
// Player doc changes; a linked User login keeps its own name and email.
export async function PATCH(request, { params }) {
    const auth = await requireAnyPermission(["manage_players", "player_update"]);
    if (!auth.authorized) return auth.response;
    if (!hasRole(auth.user, "admin")) {
        return NextResponse.json({ success: false, error: "Only admins can rename players" }, { status: 403 });
    }

    try {
        await dbConnect();
        const { id } = await params;
        if (!mongoose.isValidObjectId(id)) {
            return NextResponse.json({ success: false, error: "Invalid player" }, { status: 400 });
        }
        const { values, errors } = validatePlayerName(await request.json().catch(() => null));
        const firstError = Object.values(errors)[0];
        if (firstError) {
            return NextResponse.json({ success: false, error: firstError, fieldErrors: errors }, { status: 400 });
        }

        const player = await Player.findById(id).select("name").lean();
        if (!player) {
            return NextResponse.json({ success: false, error: "Player not found" }, { status: 404 });
        }
        if (player.name !== values.name) {
            await Player.updateOne({ _id: id }, { $set: { name: values.name } }, { runValidators: true });
            await refreshPlayerStatsDisplay(id);
        }
        return NextResponse.json({ success: true, data: { _id: id, name: values.name } });
    } catch (error) {
        if (error.code === 11000) {
            return NextResponse.json({ success: false, error: duplicateNameMessage() }, { status: 409 });
        }
        console.error("[players/identity] rename failed:", error);
        return NextResponse.json({ success: false, error: "Couldn't rename the player — please try again" }, { status: 500 });
    }
}

// DELETE /api/players/:id/identity
// Admin only. Removes a person made by "Create new person" that nothing uses
// yet (no login, stats, games, awards, roster spot or merge). Refused with 409
// otherwise, so no history is orphaned.
export async function DELETE(_request, { params }) {
    const auth = await requireAnyPermission(["manage_players", "player_update"]);
    if (!auth.authorized) return auth.response;
    if (!hasRole(auth.user, "admin")) {
        return NextResponse.json({ success: false, error: "Only admins can remove a player here" }, { status: 403 });
    }

    try {
        await dbConnect();
        const { id } = await params;
        if (!mongoose.isValidObjectId(id)) {
            return NextResponse.json({ success: false, error: "Invalid player" }, { status: 400 });
        }
        const result = await removeNewPerson(id);
        if (!result.ok) {
            return NextResponse.json({ success: false, error: result.error }, { status: result.status });
        }
        return NextResponse.json({ success: true, data: { _id: id } });
    } catch (error) {
        console.error("[players/identity] remove failed:", error);
        return NextResponse.json({ success: false, error: "Couldn't remove the player — please try again" }, { status: 500 });
    }
}
