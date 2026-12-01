import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import Player from "@/models/Player";
import Organization from "@/models/Organization";
import { requireAnyPermission, hasRole } from "@/lib/apiAuth";
import {
    validatePlayerName,
    parseOrganizationId,
    newPersonDocument,
    duplicateNameMessage,
    sameNamePattern,
} from "@/lib/playerIdentity";
import { clearSoftDeletedPlayerDuplicate } from "@/lib/playerDuplicates";

// POST /api/players/identity  { firstName, lastName, organization? }
// Admin only. Creates a normal player record for a person who has no login
// (e.g. someone who has left), so archive stand-ins can be merged into them
// via POST /api/players/:id/merge. Returns the new record.
export async function POST(request) {
    const auth = await requireAnyPermission(["manage_players", "player_update"]);
    if (!auth.authorized) return auth.response;
    if (!hasRole(auth.user, "admin")) {
        return NextResponse.json({ success: false, error: "Only admins can create a new person" }, { status: 403 });
    }

    try {
        await dbConnect();
        const body = await request.json().catch(() => null);
        const { values, errors } = validatePlayerName(body);
        const organization = parseOrganizationId(body?.organization);
        const firstError = Object.values(errors)[0] || (!organization.ok && organization.error);
        if (firstError) {
            return NextResponse.json({ success: false, error: firstError, fieldErrors: errors }, { status: 400 });
        }
        if (organization.value && !(await Organization.exists({ _id: organization.value }))) {
            return NextResponse.json({ success: false, error: "Organization not found" }, { status: 400 });
        }

        // Same name, ignoring case, in the same organization: say who it is
        // instead of creating a near-duplicate.
        const existing = await Player.findOne(sameNamePattern(values.name, organization.value)).select("name").lean();
        if (existing) {
            return NextResponse.json({ success: false, error: duplicateNameMessage(existing.name) }, { status: 409 });
        }

        // A trashed player with the same {user: null, organization, name} key
        // still holds the unique index; clear it (or 409 if it has records).
        await clearSoftDeletedPlayerDuplicate({ user: null, organization: organization.value, name: values.name });

        const player = await Player.create(newPersonDocument({ name: values.name, organization: organization.value }));
        return NextResponse.json({
            success: true,
            data: { _id: player._id, name: player.name, organization: player.organization },
        }, { status: 201 });
    } catch (error) {
        if (error?.status === 409) {
            return NextResponse.json({ success: false, error: error.message }, { status: 409 });
        }
        if (error.code === 11000) {
            return NextResponse.json({ success: false, error: duplicateNameMessage() }, { status: 409 });
        }
        console.error("[players/identity] create failed:", error);
        return NextResponse.json({ success: false, error: "Couldn't create the player — please try again" }, { status: 500 });
    }
}
