// Optional ?category= narrowing for the public leagues and games endpoints
// (e.g. xFlag asking for "Youth" leagues only). League.category is free text,
// so the value is matched as a whole, case-insensitively, after escaping —
// never as a raw pattern. Pure CommonJS so it runs under `node --test`.

const { normalize, exactRegex } = require("./searchRegex.js");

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
 * Mongo filter fragment on League.category: a case-insensitive whole-value
 * match, or {} when no category is requested.
 * @param {string|null} category
 * @returns {object}
 */
function leagueCategoryFilter(category) {
    const regex = category ? exactRegex(category) : null;
    return regex ? { category: regex } : {};
}

/**
 * In-memory twin of leagueCategoryFilter, for lists already loaded
 * (the cached org-wide games carry their league's category as leagueCategory).
 * @param {unknown} value
 * @param {string} category
 * @returns {boolean}
 */
function matchesCategory(value, category) {
    return typeof value === "string" && value.toLowerCase() === category.toLowerCase();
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
    leagueCategoryFilter,
    matchesCategory,
    gamesInCategory,
    MAX_CATEGORY_LENGTH,
};
