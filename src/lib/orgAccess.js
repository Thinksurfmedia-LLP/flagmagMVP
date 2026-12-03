// Server-side organization scoping for admin/organizer API routes.
// Rules live in lib/orgScope.js; this module loads the user's links from the
// database (always fresh — role links can change after a token is issued).
// Call these after dbConnect().
import { NextResponse } from "next/server";
import User from "@/models/User";
import Organization from "@/models/Organization";
import County from "@/models/County";
import State from "@/models/State";
import Player from "@/models/Player";
import Team from "@/models/Team";
import { ALL_ORGANIZATIONS, managedOrganizationIds, canManageOrganizationId, canManageAnyOf, orgCoversCounty } from "@/lib/orgScope";

function rolesOf(authUser) {
    return authUser?.roles?.length ? authUser.roles : [authUser?.role].filter(Boolean);
}

export async function getManagedOrganizations(authUser) {
    const roles = rolesOf(authUser);
    if (roles.includes("admin")) return managedOrganizationIds(roles, null);
    const userDoc = await User.findById(authUser.id).select("organization roleOrganizations").lean();
    return managedOrganizationIds(roles, userDoc);
}

export async function canManageOrganization(authUser, organizationId) {
    return canManageOrganizationId(await getManagedOrganizations(authUser), organizationId);
}

export async function canManageAnyOrganization(authUser, organizationIds) {
    return canManageAnyOf(await getManagedOrganizations(authUser), organizationIds);
}

/**
 * May this user add/edit/delete venues in a county? Site admins: anywhere.
 * Organizers: only counties one of their organizations operates in.
 * Pass `countyId` (existing venue) or `countyName` + `stateAbbr` (new venue).
 */
export async function canManageCounty(authUser, { countyId, countyName, stateAbbr }) {
    const managed = await getManagedOrganizations(authUser);
    if (managed === ALL_ORGANIZATIONS) return true;
    if (managed.size === 0) return false;

    let target = { countyId, countyName, stateAbbr };
    if (countyId && !(countyName && stateAbbr)) {
        // Org locations may list the county by name only; resolve the names too.
        const county = await County.findById(countyId).select("name state").lean();
        const state = county?.state ? await State.findById(county.state).select("abbreviation").lean() : null;
        target = { countyId, countyName: county?.name, stateAbbr: state?.abbreviation };
    }

    const orgs = await Organization.find({ _id: { $in: [...managed] } }).select("locations").lean();
    return orgs.some((org) => orgCoversCounty(org.locations, target));
}

/**
 * May this user edit/delete a player? Site admins: any. Organizers: players of
 * their organization, or rostered on one of its teams (same rule as the
 * organizer's player list in GET /api/players). Returns null if not found.
 */
export async function canManagePlayer(authUser, playerId) {
    const player = await Player.findById(playerId).select("organization").lean();
    if (!player) return null;
    const managed = await getManagedOrganizations(authUser);
    if (managed === ALL_ORGANIZATIONS) return true;
    if (canManageOrganizationId(managed, player.organization)) return true;
    if (managed.size === 0) return false;
    return Boolean(await Team.exists({ organization: { $in: [...managed] }, "players.player": player._id }));
}

export function orgForbidden(message = "You can only manage your own organization") {
    return NextResponse.json({ success: false, error: message }, { status: 403 });
}
