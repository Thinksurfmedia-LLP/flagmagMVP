// Storefront API keys: "sfk_<8 lowercase hex>_<43 base64url chars>".
// Only the sha256 hash and the prefix are stored; the plaintext is shown once.

const crypto = require("crypto");

const KEY_RE = /^sfk_([a-f0-9]{8})_([A-Za-z0-9_-]{43})$/;
const HEX64_RE = /^[a-f0-9]{64}$/;
const PREVIOUS_KEY_GRACE_MS = 24 * 60 * 60 * 1000;

function hashApiKey(key) {
    return crypto.createHash("sha256").update(String(key), "utf8").digest("hex");
}

function generateApiKey() {
    const prefix = crypto.randomBytes(4).toString("hex");
    const secret = crypto.randomBytes(32).toString("base64url");
    const key = `sfk_${prefix}_${secret}`;
    return { key, prefix, hash: hashApiKey(key) };
}

/** @returns {{key: string, prefix: string} | null} */
function parseApiKey(raw) {
    if (typeof raw !== "string") {
        return null;
    }
    const match = KEY_RE.exec(raw);
    return match ? { key: raw, prefix: match[1] } : null;
}

/** Constant-time comparison of two sha256 hex digests. Anything that is not 64 hex chars never matches. */
function keysMatch(hexA, hexB) {
    if (typeof hexA !== "string" || typeof hexB !== "string") {
        return false;
    }
    if (!HEX64_RE.test(hexA) || !HEX64_RE.test(hexB)) {
        return false;
    }
    return crypto.timingSafeEqual(Buffer.from(hexA, "hex"), Buffer.from(hexB, "hex"));
}

function maskKey(prefix) {
    return `sfk_${prefix}_\u2026`;
}

module.exports = {
    KEY_RE,
    PREVIOUS_KEY_GRACE_MS,
    generateApiKey,
    parseApiKey,
    hashApiKey,
    keysMatch,
    maskKey,
};
