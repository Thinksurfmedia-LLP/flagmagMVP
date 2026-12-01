// Helpers for MongoDB duplicate-key errors (E11000) raised by unique indexes.
// Pure CommonJS so the message logic runs under `node --test`
// (see tests/duplicateErrors.test.js).

const DUPLICATE_KEY_CODE = 11000;

function isDuplicateKeyError(err) {
    return err?.code === DUPLICATE_KEY_CODE;
}

// Friendly 409 text for a live player that collides with the
// {user, organization, name} unique index. `name` comes from the request or
// from the error's keyValue; it may be missing.
function duplicatePlayerMessage(name) {
    const trimmed = typeof name === "string" ? name.trim() : "";
    const subject = trimmed ? `A player named "${trimmed}"` : "A player";
    return `${subject} already exists for this user in this organization.`;
}

module.exports = { isDuplicateKeyError, duplicatePlayerMessage };
