const test = require("node:test");
const assert = require("node:assert/strict");
const {
    normalizeCategoryParam,
    leagueCategoryFilter,
    matchesCategory,
    gamesInCategory,
    MAX_CATEGORY_LENGTH,
} = require("../src/lib/categoryFilter.js");

test("keeps a trimmed category and ignores absent, blank or over-long values", () => {
    assert.equal(normalizeCategoryParam("  Youth "), "Youth");
    for (const value of [null, undefined, "", "   ", "x".repeat(MAX_CATEGORY_LENGTH + 1)]) {
        assert.equal(normalizeCategoryParam(value), null, String(value));
    }
    assert.equal(normalizeCategoryParam("x".repeat(MAX_CATEGORY_LENGTH)), "x".repeat(MAX_CATEGORY_LENGTH));
});

test("builds an anchored, case-insensitive League.category filter", () => {
    const filter = leagueCategoryFilter("youth");
    assert.ok(filter.category instanceof RegExp);
    assert.equal(filter.category.flags, "i");
    assert.equal(filter.category.test("Youth"), true);
    assert.equal(filter.category.test("YOUTH"), true);
    assert.equal(filter.category.test("Youth Girls"), false);
    assert.equal(filter.category.test("Adult Youth"), false);
});

test("escapes regex metacharacters so the category matches literally", () => {
    const filter = leagueCategoryFilter("U(12)+.*");
    assert.equal(filter.category.test("U(12)+.*"), true);
    assert.equal(filter.category.test("U12"), false);
    assert.equal(filter.category.test("U(12)++"), false);
});

test("applies no filter when no category is requested", () => {
    assert.deepEqual(leagueCategoryFilter(null), {});
    assert.deepEqual(leagueCategoryFilter(""), {});
});

test("matchesCategory compares case-insensitively and rejects non-strings", () => {
    assert.equal(matchesCategory("Youth", "YOUTH"), true);
    assert.equal(matchesCategory("Adult", "Youth"), false);
    assert.equal(matchesCategory(undefined, "Youth"), false);
    assert.equal(matchesCategory(null, "Youth"), false);
});

test("gamesInCategory keeps only games of matching leagues, without mutating input", () => {
    const games = [
        { _id: "a", leagueCategory: "Youth" },
        { _id: "b", leagueCategory: "Adult" },
        { _id: "c", leagueCategory: "youth" },
    ];
    const snapshot = [...games];
    assert.deepEqual(gamesInCategory(games, "Youth").map((g) => g._id), ["a", "c"]);
    assert.deepEqual(games, snapshot);
});

test("gamesInCategory returns every game when no category is requested", () => {
    const games = [{ _id: "a", leagueCategory: "Adult" }];
    assert.equal(gamesInCategory(games, null), games);
});

const { categoryPattern, categoryCacheKey } = require("../src/lib/categoryFilter.js");

test("the Mongo pattern and the in-memory matcher agree on every input", () => {
    const cases = [
        ["Youth", "Youth"],
        ["Youth", "youth"],
        ["  Youth  ", "Youth"],
        ["Youth", "  Youth "],
        ["\tYouth\n", "Youth"],
        ["Youth Girls", "Youth"],
        ["Adult Youth", "Youth"],
        ["Youth", "Adult"],
        ["", "Youth"],
        ["   ", "Youth"],
        ["U(12)+.*", "U(12)+.*"],
        ["U12", "U(12)+.*"],
        ["a.c", "abc"],
        ["Youth", "Yo.th"],
        [null, "Youth"],
        [undefined, "Youth"],
        [42, "42"],
    ];
    for (const [value, category] of cases) {
        const pattern = categoryPattern(category);
        const viaRegex = typeof value === "string" && pattern.test(value);
        assert.equal(matchesCategory(value, category), viaRegex, `${JSON.stringify(value)} vs ${JSON.stringify(category)}`);
    }
});

test("categoryPattern is anchored and tolerates surrounding whitespace only", () => {
    const pattern = categoryPattern("Youth");
    assert.equal(pattern.source, "^\\s*Youth\\s*$");
    assert.equal(pattern.test("  youth\t"), true);
    assert.equal(pattern.test("Youth Girls"), false);
    assert.equal(categoryPattern("   "), null);
});

test("categoryCacheKey folds case and surrounding whitespace into one key", () => {
    assert.equal(categoryCacheKey("  Youth "), categoryCacheKey("YOUTH"));
    assert.equal(categoryCacheKey("  Youth "), "youth");
    assert.equal(categoryCacheKey(null), "");
    assert.equal(categoryCacheKey("   "), "");
    assert.equal(categoryCacheKey("x".repeat(MAX_CATEGORY_LENGTH + 1)), "");
});
