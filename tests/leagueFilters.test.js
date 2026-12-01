const test = require("node:test");
const assert = require("node:assert/strict");
const {
    MAX_FILTER_LENGTH,
    parseLeagueFilters,
    parseSeasonIds,
    buildLeagueQuery,
    collectLeagueLocations,
    excludePlayoffLeagues,
} = require("../src/lib/leagueFilters.js");

const SEASON_A = "6ae8de37e6896bb733f10d4c";
const SEASON_B = "6ae8de37e6896bb733f10d4d";

test("parseLeagueFilters trims values and maps blanks to null", () => {
    assert.deepEqual(parseLeagueFilters({ location: "  Austin ", category: "" }).filters, {
        location: "Austin",
        category: null,
    });
    assert.deepEqual(parseLeagueFilters({}).filters, { location: null, category: null });
});

test("parseLeagueFilters rejects values longer than the cap", () => {
    const tooLong = "x".repeat(MAX_FILTER_LENGTH + 1);
    assert.match(parseLeagueFilters({ location: tooLong }).error, /100 characters/);
    assert.equal(parseLeagueFilters({ category: "x".repeat(MAX_FILTER_LENGTH) }).error, undefined);
});

test("parseSeasonIds keeps only 24-hex ids", () => {
    assert.deepEqual(parseSeasonIds(` ${SEASON_A}, bogus ,,${SEASON_B} `), [SEASON_A, SEASON_B]);
    assert.deepEqual(parseSeasonIds(null), []);
});

test("buildLeagueQuery with no filters only scopes org and seasons", () => {
    const query = buildLeagueQuery({ organizationId: "org", seasonIds: [SEASON_A] });
    assert.deepEqual(query, { organization: "org", season: { $in: [SEASON_A] } });
});

test("buildLeagueQuery matches location against location or locations, case-insensitively", () => {
    const query = buildLeagueQuery({ organizationId: "org", seasonIds: [SEASON_A], location: "Austin (TX)" });
    assert.equal(query.$or.length, 2);
    const [byLocation, byLocations] = query.$or;
    assert.ok(byLocation.location.test("austin (tx)"));
    assert.ok(byLocations.locations.test("AUSTIN (TX)"));
    assert.equal(byLocation.location.test("Austin"), false);
});

test("buildLeagueQuery escapes regex metacharacters in location", () => {
    const query = buildLeagueQuery({ organizationId: "org", seasonIds: [SEASON_A], location: "A.B*" });
    assert.ok(query.$or[0].location.test("a.b*"));
    assert.equal(query.$or[0].location.test("AxBBB"), false);
});

test("buildLeagueQuery adds a case-insensitive category match", () => {
    const query = buildLeagueQuery({ organizationId: "org", seasonIds: [SEASON_A], category: "Youth" });
    assert.ok(query.category.test("youth"));
    assert.equal(query.$or, undefined);
});

test("collectLeagueLocations merges location and locations, trimmed and sorted", () => {
    const leagues = [
        { location: " Dallas ", locations: ["Austin", "  "] },
        { location: "", locations: ["austin", "Boston"] },
        { location: "dallas", locations: null },
    ];
    assert.deepEqual(collectLeagueLocations(leagues), ["Austin", "Boston", "Dallas"]);
});

test("collectLeagueLocations returns an empty list when nothing is set", () => {
    assert.deepEqual(collectLeagueLocations([{ location: "", locations: [] }, {}]), []);
    assert.deepEqual(collectLeagueLocations([]), []);
});

test("buildLeagueQuery location match tolerates whitespace around the stored value", () => {
    const query = buildLeagueQuery({ organizationId: "org", seasonIds: [SEASON_A], location: "Austin" });
    const [byLocation, byLocations] = query.$or;
    assert.ok(byLocation.location.test("Austin "));
    assert.ok(byLocation.location.test("  austin\t"));
    assert.ok(byLocations.locations.test(" AUSTIN "));
    assert.equal(byLocation.location.test("Austin Heights"), false);
});

test("buildLeagueQuery category match tolerates whitespace and stays anchored", () => {
    const query = buildLeagueQuery({ organizationId: "org", seasonIds: [SEASON_A], category: "Youth" });
    assert.ok(query.category.test(" youth "));
    assert.equal(query.category.test("Youth League"), false);
    assert.equal(query.category.test("Old Youth"), false);
});

test("excludePlayoffLeagues drops only playoffs leagues", () => {
    const leagues = [
        { name: "Spring", leagueType: "regular" },
        { name: "Cup", leagueType: "playoffs" },
        { name: "Legacy" },
    ];
    assert.deepEqual(excludePlayoffLeagues(leagues).map((l) => l.name), ["Spring", "Legacy"]);
});

test("location picker source excludes playoff-only locations", () => {
    const leagues = [
        { location: "Austin", leagueType: "regular" },
        { location: "Houston", leagueType: "playoffs" },
    ];
    assert.deepEqual(collectLeagueLocations(excludePlayoffLeagues(leagues)), ["Austin"]);
});
