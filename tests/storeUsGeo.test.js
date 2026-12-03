const test = require("node:test");
const assert = require("node:assert/strict");
const { US_STATES, isUsState, citiesForState, normalizeZip, zipMatchesState } = require("../src/lib/store/usGeo.js");

test("51 entries incl. DC", () => { assert.equal(US_STATES.length, 51); assert.ok(isUsState("DC")); assert.ok(!isUsState("PR")); });
test("cities for MA include Boston, sorted, unique", () => {
    const c = citiesForState("MA"); assert.ok(c.includes("Boston")); assert.deepEqual(c, [...new Set(c)].sort((a, b) => a.localeCompare(b)));
});
test("zip normalize keeps leading zero and accepts ZIP+4", () => {
    assert.equal(normalizeZip("02108"), "02108"); assert.equal(normalizeZip("02108-1234"), "02108");
    assert.equal(normalizeZip("2108"), null); assert.equal(normalizeZip("abcde"), null);
});
test("zip/state match", () => { assert.equal(zipMatchesState("02108", "MA"), true); assert.equal(zipMatchesState("02108", "NY"), false); });
test("unknown state gives empty city list", () => assert.deepEqual(citiesForState("XX"), []));
test("multi-word state names are properly cased", () => {
    const name = (code) => US_STATES.find((s) => s.code === code).name;
    assert.equal(name("DC"), "District of Columbia");
    assert.equal(name("NH"), "New Hampshire");
});
