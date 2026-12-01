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

/** Message for a 409 when a name collides with an existing record (unique index). */
function duplicateNameMessage() {
    return "A player with this name already exists in this organization. Search for them instead, or use a different name.";
}

module.exports = {
    MAX_NAME_PART_LENGTH,
    validatePlayerName,
    parseOrganizationId,
    newPersonDocument,
    duplicateNameMessage,
};
