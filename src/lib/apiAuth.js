import { getAuthState, getUserOrgIds } from "@/lib/auth";
import { NextResponse } from "next/server";
import { permissionGateRefusal } from "@/lib/statsAppAccess";

const PERMISSION_COMPATIBILITY = {
    manage_organizations: ["organization_view", "organization_create", "organization_update", "organization_delete"],
    manage_leagues: ["league_view", "league_create", "league_update", "league_delete"],
    manage_seasons: ["season_view", "season_create", "season_update", "season_delete"],
    manage_games: ["game_view", "game_create", "game_update", "game_delete"],
    manage_players: ["player_view", "player_create", "player_update", "player_delete"],
    manage_teams: ["team_view", "team_create", "team_update", "team_delete"],
    manage_users: ["user_view", "user_create", "user_update", "user_delete"],
};

/**
 * Check if the current request is from an authenticated user.
 * Returns the user payload or a 401 response.
 */
export async function requireAuth() {
    const { user, invalidated } = await getAuthState();
    if (!user) {
        return {
            authorized: false,
            response: NextResponse.json(
                { success: false, error: "Authentication required", invalidated },
                { status: 401 }
            ),
        };
    }
    return { authorized: true, user };
}

/**
 * Check if the current request is from an admin or organizer.
 * Returns the user payload or a 403 response.
 */
export async function requireAdmin() {
    const auth = await requireAuth();
    if (!auth.authorized) return auth;

    const allRoles = auth.user.roles?.length ? auth.user.roles : [auth.user.role];
    if (!allRoles.includes("admin") && !allRoles.includes("organizer")) {
        return {
            authorized: false,
            response: NextResponse.json(
                { success: false, error: "Admin or organizer access required" },
                { status: 403 }
            ),
        };
    }
    return auth;
}

/**
 * Check if the current request is from a site admin (not organizers).
 * Returns the user payload or a 403 response.
 */
export async function requireSiteAdmin() {
    const auth = await requireAuth();
    if (!auth.authorized) return auth;

    const allRoles = auth.user.roles?.length ? auth.user.roles : [auth.user.role];
    if (!allRoles.includes("admin")) {
        return {
            authorized: false,
            response: NextResponse.json(
                { success: false, error: "Admin access required" },
                { status: 403 }
            ),
        };
    }
    return auth;
}

/**
 * Check if the current request is from an admin, organizer, OR statistician.
 * Used for game management actions (start, score) that statisticians need access to.
 */
export async function requireAdminOrStatistician() {
    const auth = await requireAuth();
    if (!auth.authorized) return auth;

    const allRoles = auth.user.roles?.length ? auth.user.roles : [auth.user.role];
    if (!allRoles.includes("admin") && !allRoles.includes("organizer") && !allRoles.includes("statistician")) {
        return {
            authorized: false,
            response: NextResponse.json(
                { success: false, error: "Admin, organizer, or statistician access required" },
                { status: 403 }
            ),
        };
    }
    return auth;
}

/**
 * Every organization id (as strings) this user belongs to: the token's org,
 * their primary organization, and every role-specific link (organizer,
 * statistician, ...). Statisticians usually have no primary organization, so
 * checking only that — or only organizer[0] — wrongly locks them out.
 */
export async function getUserOrganizationIds(authUser) {
    const ids = new Set(await getUserOrgIds(authUser.id));
    if (authUser.organization?.id) ids.add(String(authUser.organization.id));
    return ids;
}

/**
 * Check if a user has a specific role (checks both primary role and roles array).
 */
export function hasRole(user, role) {
    const allRoles = user.roles?.length ? user.roles : [user.role];
    return allRoles.includes(role);
}

/**
 * Stats Viewer accounts are read-only: no permission gate lets them through,
 * see lib/statsAppAccess.js. Returns a 403 result, or null to carry on.
 */
function refuseViewOnly(user) {
    const refusal = permissionGateRefusal(user);
    if (!refusal) return null;
    return {
        authorized: false,
        response: NextResponse.json({ success: false, error: refusal.error }, { status: refusal.status }),
    };
}

/**
 * Check if the user has a specific permission or is an admin.
 * Admins bypass all permission checks.
 */
export async function requirePermission(permission) {
    const auth = await requireAuth();
    if (!auth.authorized) return auth;

    if (hasRole(auth.user, "admin")) return auth;
    const viewOnlyRefusal = refuseViewOnly(auth.user);
    if (viewOnlyRefusal) return viewOnlyRefusal;
    if (permission === "view_dashboard") return auth;

    const perms = auth.user.permissions || [];
    const compatiblePerms = PERMISSION_COMPATIBILITY[permission] || [];
    const hasPermission = perms.includes(permission) || compatiblePerms.some((perm) => perms.includes(perm));

    if (!hasPermission) {
        return {
            authorized: false,
            response: NextResponse.json(
                { success: false, error: `Permission required: ${permission}` },
                { status: 403 }
            ),
        };
    }
    return auth;
}

/**
 * Check if the user has at least one of the provided permissions or is an admin.
 */
export async function requireAnyPermission(permissions = []) {
    const auth = await requireAuth();
    if (!auth.authorized) return auth;

    if (hasRole(auth.user, "admin")) return auth;
    const viewOnlyRefusal = refuseViewOnly(auth.user);
    if (viewOnlyRefusal) return viewOnlyRefusal;

    const perms = auth.user.permissions || [];
    const hasAny = permissions.some((permission) => {
        if (perms.includes(permission)) return true;
        // Check if user has a parent permission that covers this one
        for (const [parent, children] of Object.entries(PERMISSION_COMPATIBILITY)) {
            if (children.includes(permission) && perms.includes(parent)) return true;
        }
        // Check if this permission is a parent that covers any child the user has
        const compatiblePerms = PERMISSION_COMPATIBILITY[permission] || [];
        if (compatiblePerms.some((p) => perms.includes(p))) return true;
        return false;
    });

    if (!hasAny) {
        return {
            authorized: false,
            response: NextResponse.json(
                { success: false, error: `One of these permissions is required: ${permissions.join(", ")}` },
                { status: 403 }
            ),
        };
    }

    return auth;
}
