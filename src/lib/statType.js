// Allowlist for the ?statType= query param on the stats routes.
// Pure CommonJS so it runs under `node --test`.

const STAT_TYPES = ["passing", "receiving", "rushing", "defensive"];
const DEFAULT_STAT_TYPE = "passing";

/**
 * Resolves ?statType=. A missing or empty value falls back to passing; any
 * other value must be on the allowlist or the route answers 400.
 * @param {string|null} value
 * @returns {{statType: string} | {error: string}}
 */
function parseStatType(value) {
    if (value === null || value === undefined || value === "") {
        return { statType: DEFAULT_STAT_TYPE };
    }
    if (!STAT_TYPES.includes(value)) {
        return { error: `statType must be one of: ${STAT_TYPES.join(", ")}` };
    }
    return { statType: value };
}

module.exports = { STAT_TYPES, DEFAULT_STAT_TYPE, parseStatType };
