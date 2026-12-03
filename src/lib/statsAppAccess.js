// Who may sign in to the stats app (mobile-app/) and whether they may record.
//
// Statisticians record games. A "Stats Viewer" (e.g. a league office account
// that only needs to follow games for one organization) can sign in and see
// that organization's games, plays and stats, but never change anything.
//
// The server enforces that, not the app's `viewOnly` flag (which only decides
// what the app shows). Write endpoints are gated one of two ways:
//   - by role (requireAdmin / requireAdminOrStatistician): a Stats Viewer has
//     none of those roles;
//   - by permission (requirePermission / requireAnyPermission): those refuse
//     view-only users outright via permissionGateRefusal below. Checking the
//     role's permission list isn't enough — PERMISSION_COMPATIBILITY lets a
//     lone game_view satisfy a manage_games gate (game reset, create, ...).

const STATS_VIEWER_ROLE = "stats_viewer";
const STATS_APP_ROLES = ["statistician", STATS_VIEWER_ROLE];
const RECORDING_ROLES = ["statistician", "organizer", "admin"];

/**
 * @param {{ role?: string, roles?: string[] } | null | undefined} user
 * @returns {string[]}
 */
function userRoles(user) {
    if (user?.roles?.length) return [...user.roles];
    return user?.role ? [user.role] : [];
}

/**
 * @param {string[] | undefined} roles
 * @returns {boolean}
 */
function canUseStatsApp(roles) {
    return (roles || []).some((r) => STATS_APP_ROLES.includes(r));
}

/**
 * @param {string[] | undefined} roles
 * @returns {boolean}
 */
function isStatsAppViewOnly(roles) {
    const list = roles || [];
    return list.includes(STATS_VIEWER_ROLE) && !list.some((r) => RECORDING_ROLES.includes(r));
}

/**
 * Permission gates (lib/apiAuth.js) call this first. A view-only user never
 * passes one, whatever permissions their roles carry.
 * @param {{ role?: string, roles?: string[] }} user - auth token payload
 * @returns {{ status: number, error: string } | null} refusal, or null to continue
 */
function permissionGateRefusal(user) {
    if (!isStatsAppViewOnly(userRoles(user))) return null;
    return { status: 403, error: "This account is view-only" };
}

module.exports = { STATS_VIEWER_ROLE, userRoles, canUseStatsApp, isStatsAppViewOnly, permissionGateRefusal };
