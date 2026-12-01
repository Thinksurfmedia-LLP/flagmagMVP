// Query helpers for the season leaderboard and its location list
// (GET /api/organizations/[slug]/seasons/leaderboard and .../seasons/locations).
// Pure CommonJS so it runs under `node --test`.

const { escapeRegex, normalize } = require("./searchRegex.js");

const MAX_FILTER_LENGTH = 100;
const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;

/** Trimmed text, or null when the value is missing or blank. */
function cleanText(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
}

/**
 * Parses the optional ?location= and ?category= params.
 * Returns { filters: { location, category } } or { error } when a value is
 * longer than MAX_FILTER_LENGTH (the route answers 400 in that case).
 * @param {{location?: string|null, category?: string|null}} params
 */
function parseLeagueFilters({ location, category } = {}) {
    const filters = { location: cleanText(location), category: cleanText(category) };
    const tooLong = [filters.location, filters.category].some((v) => v && v.length > MAX_FILTER_LENGTH);
    if (tooLong) {
        return { error: `Filter values must be ${MAX_FILTER_LENGTH} characters or fewer` };
    }
    return { filters };
}

/**
 * ?seasons= as a list of 24-hex season ids. Anything else is dropped so a
 * malformed id can't reach the query and turn into a cast error.
 * @param {string|null} value
 * @returns {string[]}
 */
function parseSeasonIds(value) {
    return String(value || "")
        .split(",")
        .map((id) => id.trim())
        .filter((id) => OBJECT_ID_RE.test(id));
}

/**
 * Case-insensitive whole-value match that tolerates surrounding whitespace on
 * the stored value, so "Austin " still matches the trimmed "Austin" the
 * locations picker shows. Null when there is nothing to match.
 */
function wholeValueRegex(input) {
    const text = normalize(input);
    return text === null ? null : new RegExp(`^\\s*${escapeRegex(text)}\\s*$`, "i");
}

/**
 * Mongo filter for an org's leagues in the given seasons, narrowed by
 * location (matches League.location or any entry of League.locations) and
 * category. Both comparisons are case-insensitive whole-value matches.
 */
function buildLeagueQuery({ organizationId, seasonIds, location, category }) {
    const query = { organization: organizationId, season: { $in: seasonIds } };
    const locationRe = wholeValueRegex(location);
    if (locationRe) query.$or = [{ location: locationRe }, { locations: locationRe }];
    const categoryRe = wholeValueRegex(category);
    if (categoryRe) query.category = categoryRe;
    return query;
}

/**
 * Drops playoff leagues. The season leaderboard and its location picker both
 * use this so a location only appears when the leaderboard can match it.
 * @template T
 * @param {Array<T & {leagueType?: string}>} leagues
 * @returns {T[]}
 */
function excludePlayoffLeagues(leagues) {
    return leagues.filter((league) => league.leagueType !== "playoffs");
}

/**
 * Distinct, non-empty, trimmed locations from the given leagues (their
 * `location` and `locations`), deduped case-insensitively and sorted.
 * The first spelling seen is the one returned.
 * @param {Array<{location?: string, locations?: string[]}>} leagues
 * @returns {string[]}
 */
function collectLeagueLocations(leagues) {
    const byKey = new Map();
    for (const league of leagues) {
        const candidates = [league.location, ...(Array.isArray(league.locations) ? league.locations : [])];
        for (const raw of candidates) {
            const name = cleanText(raw);
            if (!name) continue;
            const key = name.toLowerCase();
            if (!byKey.has(key)) byKey.set(key, name);
        }
    }
    return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

module.exports = {
    MAX_FILTER_LENGTH,
    parseLeagueFilters,
    parseSeasonIds,
    buildLeagueQuery,
    collectLeagueLocations,
    excludePlayoffLeagues,
};
