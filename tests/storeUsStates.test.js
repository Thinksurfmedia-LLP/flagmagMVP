const test = require("node:test");
const assert = require("node:assert/strict");
const { US_STATES, isUsState } = require("../src/lib/store/usStates.js");

test("lists 50 states plus DC", () => assert.equal(US_STATES.length, 51));
test("DC has its full name", () => assert.equal(US_STATES.find((s) => s.code === "DC").name, "District of Columbia"));
test("sorted by name", () => {
    const names = US_STATES.map((s) => s.name);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
});
test("isUsState is case-insensitive and rejects non-states", () => {
    assert.equal(isUsState("dc"), true);
    assert.equal(isUsState(" ma "), true);
    assert.equal(isUsState("PR"), false);
    assert.equal(isUsState(undefined), false);
});
