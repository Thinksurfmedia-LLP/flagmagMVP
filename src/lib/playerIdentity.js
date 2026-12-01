// Rules for a person who has no login: creating one (admin "Create new
// person" in Merge Players) and renaming a player record. Pure CommonJS so it
// runs under `node --test`.

const MAX_NAME_PART_LENGTH = 50;
const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;
const HAS_LETTER_RE = /\p{L}/u;

const cleanPart = (value) => (typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "");

function validateNamePart(value, label) {
    if (!value) return `${label} is required`;
    if (value.length > MAX_NAME_PART_LENGTH) return `${label} must be ${MAX_NAME_PART_LENGTH} characters or fewer`;
    if (!HAS_LETTER_RE.test(value)) return `${label} must contain letters`;
    return null;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Filter for an existing player with the same name in the same organization,
 * ignoring case. `organizationId` null matches players with no organization.
 * @param {string} name  already-normalized name (see validatePlayerName)
 * @param {string | null} organizationId
 */
function sameNamePattern(name, organizationId) {
    return {
        organization: organizationId || null,
        name: { $regex: `^${escapeRegExp(name)}$`, $options: "i" },
    };
}

/**
 * Why an empty new person can't be removed, or null when it can.
 * @param {{ user: unknown, counts: { statLines?: number, gameStats?: number, plays?: number, registry?: number, awards?: number, rosters?: number, merges?: number } }} input
 * @returns {string | null}
 */
function newPersonBlocker({ user, counts }) {
    if (user) return "This player has a login, so they can't be removed here";
    const c = counts || {};
    if ((c.statLines || 0) + (c.gameStats || 0) + (c.plays || 0) + (c.registry || 0) > 0) {
        return "This player already has stats or games, so they can't be removed here";
    }
    if ((c.awards || 0) > 0) return "This player already has awards, so they can't be removed here";
    if ((c.rosters || 0) > 0) return "This player is on a team roster or has a retired number, so they can't be removed here";
    if ((c.merges || 0) > 0) return "This player was used in a merge, so they can't be removed here";
    return null;
}

/**
 * First and last name from a stored name: the first word, then the rest.
 * @param {unknown} name
 * @returns {{ firstName: string, lastName: string }}
 */
function splitPlayerName(name) {
    const [firstName = "", ...rest] = cleanPart(name).split(" ");
    return { firstName, lastName: rest.join(" ") };
}

/**
 * First and last name, trimmed and joined into the stored Player name.
 * @param {unknown} input  { firstName, lastName }
 * @returns {{ values: { name: string }, errors: Record<string, string> }}
 */
function validatePlayerName(input) {
    const source = input && typeof input === "object" ? input : {};
    const firstName = cleanPart(source.firstName);
    const lastName = cleanPart(source.lastName);
    const errors = {};
    const firstError = validateNamePart(firstName, "First name");
    const lastError = validateNamePart(lastName, "Last name");
    if (firstError) errors.firstName = firstError;
    if (lastError) errors.lastName = lastError;
    return { values: { name: `${firstName} ${lastName}`.trim() }, errors };
}

/**
 * The organization a new person is filed under. Optional: a person may have
 * no organization, same as the stand-in records they're merged with.
 * @param {unknown} value
 * @returns {{ ok: true, value: string | null } | { ok: false, error: string }}
 */
function parseOrganizationId(value) {
    if (value === undefined || value === null || value === "") return { ok: true, value: null };
    if (typeof value !== "string" || !OBJECT_ID_RE.test(value.trim())) {
        return { ok: false, error: "Invalid organization" };
    }
    return { ok: true, value: value.trim() };
}

/**
 * A normal player record with no login: not a legacy archive record, and
 * a free agent until it is put on a roster (roster sync would otherwise
 * correct a "player" status with no roster back to free_agent).
 * @param {{ name: string, organization: string | null }} input
 */
function newPersonDocument({ name, organization }) {
    return { name, organization, user: null, status: "free_agent", legacyArchive: false };
}

/**
 * Message for a 409 when a name collides with an existing record. Names the
 * existing player when we know it.
 * @param {string} [existingName]
 */
function duplicateNameMessage(existingName) {
    const who = existingName ? `A player named "${existingName}"` : "A player with this name";
    return `${who} already exists in this organization. Search for them instead, or use a different name.`;
}

module.exports = {
    MAX_NAME_PART_LENGTH,
    validatePlayerName,
    parseOrganizationId,
    newPersonDocument,
    duplicateNameMessage,
    sameNamePattern,
    newPersonBlocker,
    splitPlayerName,
};
