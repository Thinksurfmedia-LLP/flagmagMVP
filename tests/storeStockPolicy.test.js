const test = require("node:test");
const assert = require("node:assert/strict");
const { lineAvailability, variantStockLine, isSelectable } = require("../src/lib/store/stockPolicy.js");

test("stop: qty over stock refused", () => {
    assert.deepEqual(lineAvailability({ stock: 2, policy: "stop", qty: 3 }), { ok: false, error: "Only 2 left" });
});
test("stop: zero stock", () => {
    assert.deepEqual(lineAvailability({ stock: 0, policy: "stop", qty: 1 }), { ok: false, error: "Sold out" });
});
test("stop: within stock is ok", () => {
    assert.deepEqual(lineAvailability({ stock: 3, policy: "stop", qty: 3 }), { ok: true, backorderQty: 0 });
});
test("unknown policy behaves like stop", () => {
    assert.deepEqual(lineAvailability({ stock: 1, policy: "weird", qty: 2 }), { ok: false, error: "Only 1 left" });
});
test("backorder: shortfall recorded", () => {
    assert.deepEqual(lineAvailability({ stock: 1, policy: "backorder", qty: 3 }), { ok: true, backorderQty: 2 });
});
test("backorder: negative stock counts as zero", () => {
    assert.deepEqual(lineAvailability({ stock: -2, policy: "backorder", qty: 3 }), { ok: true, backorderQty: 3 });
});
test("backorder: enough stock has no shortfall", () => {
    assert.deepEqual(lineAvailability({ stock: 5, policy: "backorder", qty: 2 }), { ok: true, backorderQty: 0 });
});
test("labels", () => {
    assert.equal(variantStockLine({ stock: 0, policy: "backorder" }), "Back-order — ships when restocked");
    assert.equal(variantStockLine({ stock: 0, policy: "stop" }), "Sold out");
    assert.equal(variantStockLine({ stock: 3, policy: "stop" }), "Only 3 left");
    assert.equal(variantStockLine({ stock: 5, policy: "stop" }), "Only 5 left");
    assert.equal(variantStockLine({ stock: 6, policy: "stop" }), "In stock");
    assert.equal(isSelectable({ stock: 0, policy: "backorder" }), true);
    assert.equal(isSelectable({ stock: 0, policy: "stop" }), false);
    assert.equal(isSelectable({ stock: 1, policy: "stop" }), true);
});
