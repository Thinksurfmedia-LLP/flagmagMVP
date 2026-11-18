const test = require("node:test");
const assert = require("node:assert/strict");
const { starFills } = require("../src/lib/store/starRating");

test("fraction >= .75 is a full star, >= .25 a half star, else empty", () => {
    assert.deepEqual(starFills(4.9), ["full", "full", "full", "full", "full"]);
    assert.deepEqual(starFills(4.7), ["full", "full", "full", "full", "half"]);
    assert.deepEqual(starFills(4.2), ["full", "full", "full", "full", "empty"]);
    assert.deepEqual(starFills(3.5), ["full", "full", "full", "half", "empty"]);
});

test("zero, invalid and out-of-range values clamp safely", () => {
    assert.deepEqual(starFills(0), Array(5).fill("empty"));
    assert.deepEqual(starFills(NaN), Array(5).fill("empty"));
    assert.deepEqual(starFills(undefined), Array(5).fill("empty"));
    assert.deepEqual(starFills(9), Array(5).fill("full"));
});
