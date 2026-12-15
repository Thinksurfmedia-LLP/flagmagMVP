const test = require("node:test");
const assert = require("node:assert/strict");
const { unitsToRetake } = require("../src/lib/storefront/confirmRules.js");

test("unitsToRetake takes the full quantity when nothing is held", () => {
    const items = [{ qty: 5 }, { qty: 3 }];
    assert.deepEqual(unitsToRetake(items, [0, 0]), [5, 3]);
    assert.deepEqual(unitsToRetake(items, []), [5, 3]);
});

test("unitsToRetake skips units still held by a returnPending order", () => {
    // Give-back for line 0 failed (2 units still held); line 1 was fully returned.
    const items = [{ qty: 5 }, { qty: 3 }];
    assert.deepEqual(unitsToRetake(items, [2, 0]), [3, 3]);
});

test("unitsToRetake takes nothing when every unit is still held", () => {
    const items = [{ qty: 2 }, { qty: 1 }];
    assert.deepEqual(unitsToRetake(items, [2, 1]), [0, 0]);
});

test("unitsToRetake never returns a negative quantity", () => {
    assert.deepEqual(unitsToRetake([{ qty: 1 }], [4]), [0]);
});

test("give-back fails after the retake flip: the restore matches nothing and the order is flagged", () => {
    // The sweep claimed line 0 (heldQty set to 0), then a confirm re-took the order (stockHeld true),
    // so the restore filtered on stockHeld:false matches nothing and the claimed units are orphaned.
    const { claimRestoreFailed } = require("../src/lib/storefront/confirmRules.js");
    assert.equal(claimRestoreFailed(0), true);
    assert.equal(claimRestoreFailed(1), false);
    // A restore that threw has no modifiedCount, so it also counts as failed.
    assert.equal(claimRestoreFailed(undefined), true);
});
