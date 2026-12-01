const test = require("node:test");
const assert = require("node:assert/strict");
const { STAT_TYPES, parseStatType } = require("../src/lib/statType.js");

test("parseStatType defaults to passing when the param is missing or empty", () => {
    assert.deepEqual(parseStatType(null), { statType: "passing" });
    assert.deepEqual(parseStatType(""), { statType: "passing" });
});

test("parseStatType accepts every allowlisted value", () => {
    assert.deepEqual(STAT_TYPES, ["passing", "receiving", "rushing", "defensive"]);
    for (const value of STAT_TYPES) {
        assert.deepEqual(parseStatType(value), { statType: value });
    }
});

test("parseStatType rejects unknown values, including case variants and prototype keys", () => {
    for (const value of ["Passing", "kicking", "constructor", "__proto__", "passing;"]) {
        const result = parseStatType(value);
        assert.match(result.error, /statType must be one of/);
        assert.equal(result.statType, undefined);
    }
});
