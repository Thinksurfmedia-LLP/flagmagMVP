// Optional ?category= narrowing for the public leagues and games endpoints
// (e.g. xFlag asking for "Youth" leagues only). League.category is free text,
// so the value is matched as a whole, case-insensitively, ignoring surrounding
// whitespace on both sides, after escaping — never as a raw pattern. The Mongo
// regex and the in-memory matcher share the same rules so they always agree.
// Pure CommonJS so it runs under `node --test`.

const { normalize, escapeRegex } = require("./searchRegex.js");

const MAX_CATEGORY_LENGTH = 60;

/**
 * ?category= value, trimmed, or null when absent, blank or too long (the
 * route then ignores the param and returns every league/game, as before).
 * @param {string|null} value
 * @returns {string|null}
 */
function normalizeCategoryParam(value) {
    const text = normalize(value);
    if (text === null || text.length > MAX_CATEGORY_LENGTH) return null;
    return text;
}

/**
 * Cache-key form of a category: trimmed and lowercased, "" when none. Two
 * requests whose categories differ only by case or surrounding whitespace
 * match the same leagues, so they must share one cache entry.
 * @param {unknown} value
 * @returns {string}
 */
function categoryCacheKey(value) {
    return (normalizeCategoryParam(value) || "").toLowerCase();
}

/**
 * Anchored, case-insensitive, whitespace-tolerant pattern for one category,
 * or null when there is nothing to match. Source: ^\s*<escaped>\s*$
 * @param {string|null} category
 * @returns {RegExp|null}
 */
function categoryPattern(category) {
    const text = normalize(category);
    return text === null ? null : new RegExp(`^\\s*${escapeRegex(text)}\\s*$`, "i");
}

/**
 * Mongo filter fragment on League.category: a case-insensitive whole-value
 * match, or {} when no category is requested.
 * @param {string|null} category
 * @returns {object}
 */
function leagueCategoryFilter(category) {
    const regex = category ? categoryPattern(category) : null;
    return regex ? { category: regex } : {};
}

/**
 * In-memory twin of leagueCategoryFilter, for lists already loaded
 * (the cached org-wide games carry their league's category as leagueCategory).
 * Agrees with categoryPattern on every input.
 * @param {unknown} value
 * @param {string} category
 * @returns {boolean}
 */
function matchesCategory(value, category) {
    const wanted = normalize(category);
    if (typeof value !== "string" || wanted === null) return false;
    return value.trim().toLowerCase() === wanted.toLowerCase();
}

/**
 * The games whose league is in `category`; every game when none is requested.
 * Returns a new array and does not mutate the input.
 * @param {object[]} games
 * @param {string|null} category
 * @returns {object[]}
 */
function gamesInCategory(games, category) {
    if (!category) return games;
    return games.filter((game) => matchesCategory(game.leagueCategory, category));
}

module.exports = {
    normalizeCategoryParam,
    categoryCacheKey,
    categoryPattern,
    leagueCategoryFilter,
    matchesCategory,
    gamesInCategory,
    MAX_CATEGORY_LENGTH,
};
