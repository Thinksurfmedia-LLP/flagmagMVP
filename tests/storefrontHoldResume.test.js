const test = require("node:test");
const assert = require("node:assert/strict");
const { holdNeedsResume, unitsToFinish } = require("../src/lib/storefront/confirmRules.js");

test("unitsToFinish is zero on every line of a finished hold", () => {
    // Line 0 fully held, line 1 back-ordered by 2 units: nothing left to take.
    const items = [{ qty: 4 }, { qty: 3, backorderedQty: 2 }];
    assert.deepEqual(unitsToFinish(items, [4, 1]), [0, 0]);
});

test("unitsToFinish takes the lines an interrupted hold never reached", () => {
    // Hold died after line 0 took 2 of 5; line 1 was never taken.
    const items = [{ qty: 5 }, { qty: 3 }];
    assert.deepEqual(unitsToFinish(items, [2, 0]), [3, 3]);
});

test("unitsToFinish never returns a negative quantity", () => {
    assert.deepEqual(unitsToFinish([{ qty: 1, backorderedQty: 3 }], [0]), [0]);
});

test("holdNeedsResume is true only for a held stock hold that never completed", () => {
    assert.equal(holdNeedsResume({ stockHeld: true, holdComplete: false }), true);
    assert.equal(holdNeedsResume({ stockHeld: true }), true, "a hold without the flag is treated as incomplete");
    assert.equal(holdNeedsResume({ stockHeld: true, holdComplete: true }), false);
    assert.equal(holdNeedsResume({ stockHeld: false, holdComplete: false }), false);
    assert.equal(holdNeedsResume(null), false);
});
