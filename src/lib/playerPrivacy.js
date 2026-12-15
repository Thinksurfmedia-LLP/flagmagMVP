// What anyone may see of a Player, and what only the player or the people who
// manage them may see. GET /api/players/[id] needs no login, so contact
// details must never leave through it for a visitor.

// Contact details, plus the login the player is linked to.
export const PRIVATE_PLAYER_FIELDS = Object.freeze(["email", "phone", "address", "user"]);

/**
 * The player as a visitor may see it: a copy without the private fields.
 * @param {Record<string, unknown> | null | undefined} player
 * @returns {Record<string, unknown> | null}
 */
export function publicPlayerView(player) {
    if (!player) return null;
    return Object.fromEntries(
        Object.entries(player).filter(([field]) => !PRIVATE_PLAYER_FIELDS.includes(field))
    );
}

const PLAYER_MANAGER_ROLES = Object.freeze(["admin", "organizer"]);

/**
 * True for the roles that may edit players (the same ones requireAdmin lets
 * through). Which players an organizer may see is a separate, org-scoped check.
 * @param {{ role?: string, roles?: string[] } | null | undefined} user
 * @returns {boolean}
 */
export function isPlayerManagerRole(user) {
    if (!user) return false;
    const roles = user.roles?.length ? user.roles : [user.role];
    return roles.some((role) => PLAYER_MANAGER_ROLES.includes(role));
}

/**
 * True when the signed-in user is the account this player is linked to.
 * @param {{ id?: unknown } | null | undefined} authUser
 * @param {{ user?: unknown } | null | undefined} player
 * @returns {boolean}
 */
export function isPlayerSelf(authUser, player) {
    if (!authUser?.id || !player?.user) return false;
    return String(authUser.id) === String(player.user);
}
