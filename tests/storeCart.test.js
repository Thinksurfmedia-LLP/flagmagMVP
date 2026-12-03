const test = require("node:test");
const assert = require("node:assert/strict");
const { addLine, setQty, removeLine, setCoupon, setPreferredFulfilment, parseStored, lineCount, MAX_LINES, MAX_QTY } = require("../src/lib/store/cart.js");

const P = "a".repeat(24);
const v = (n) => n.toString(16).padStart(24, "0");
const empty = () => ({ items: [], couponCode: "", preferredFulfilment: "" });

test("addLine merges the same variant and does not mutate the input", () => {
    const cart = addLine(empty(), { productId: P, variantId: v(1), qty: 2 });
    const next = addLine(cart, { productId: P, variantId: v(1), qty: 3 });
    assert.equal(cart.items[0].qty, 2);
    assert.deepEqual(next.items, [{ productId: P, variantId: v(1), qty: 5 }]);
});
test("addLine clamps qty to MAX_QTY", () => {
    const cart = addLine(addLine(empty(), { productId: P, variantId: v(1), qty: 90 }), { productId: P, variantId: v(1), qty: 90 });
    assert.equal(cart.items[0].qty, MAX_QTY);
});
test("addLine ignores the 51st distinct line", () => {
    let cart = empty();
    for (let i = 1; i <= MAX_LINES + 1; i++) cart = addLine(cart, { productId: P, variantId: v(i), qty: 1 });
    assert.equal(cart.items.length, MAX_LINES);
    assert.equal(cart.items.some((l) => l.variantId === v(MAX_LINES + 1)), false);
});
test("addLine ignores invalid ids and qty", () => {
    assert.equal(addLine(empty(), { productId: "x", variantId: v(1), qty: 1 }).items.length, 0);
    assert.equal(addLine(empty(), { productId: P, variantId: v(1), qty: 0 }).items.length, 0);
});
test("setQty updates, clamps, and removes at 0", () => {
    const cart = addLine(empty(), { productId: P, variantId: v(1), qty: 2 });
    assert.equal(setQty(cart, v(1), 7).items[0].qty, 7);
    assert.equal(setQty(cart, v(1), 500).items[0].qty, MAX_QTY);
    assert.equal(setQty(cart, v(1), 0).items.length, 0);
});
test("removeLine and lineCount", () => {
    let cart = addLine(empty(), { productId: P, variantId: v(1), qty: 2 });
    cart = addLine(cart, { productId: P, variantId: v(2), qty: 3 });
    assert.equal(lineCount(cart), 5);
    assert.equal(removeLine(cart, v(1)).items.length, 1);
});
test("setCoupon trims and uppercases", () => {
    assert.equal(setCoupon(empty(), "  save10 ").couponCode, "SAVE10");
});
test("parseStored handles garbage, wrong shape, and valid input", () => {
    assert.deepEqual(parseStored("not json"), empty());
    assert.deepEqual(parseStored(null), empty());
    assert.deepEqual(parseStored(JSON.stringify([1, 2])), empty());
    const valid = { items: [{ productId: P, variantId: v(1), qty: 2 }], couponCode: "SAVE10", preferredFulfilment: "pickup" };
    assert.deepEqual(parseStored(JSON.stringify(valid)), valid);
    const mixed = { items: [{ productId: "bad", variantId: v(1), qty: 2 }, { productId: P, variantId: v(2), qty: 1 }], couponCode: 5, preferredFulfilment: "bogus" };
    assert.deepEqual(parseStored(JSON.stringify(mixed)), { items: [{ productId: P, variantId: v(2), qty: 1 }], couponCode: "", preferredFulfilment: "" });
});
test("setPreferredFulfilment accepts only ship, pickup or empty", () => {
    const cart = addLine(empty(), { productId: P, variantId: v(1), qty: 2 });
    assert.equal(setPreferredFulfilment(cart, "ship").preferredFulfilment, "ship");
    const pickup = setPreferredFulfilment(cart, "pickup");
    assert.equal(pickup.preferredFulfilment, "pickup");
    assert.equal(setPreferredFulfilment(pickup, "").preferredFulfilment, "");
    assert.equal(setPreferredFulfilment(pickup, "pick").preferredFulfilment, "pickup");
    assert.equal(setPreferredFulfilment(pickup, null).preferredFulfilment, "pickup");
    assert.equal(cart.preferredFulfilment, "");
    assert.deepEqual(setPreferredFulfilment(pickup, "x").items, cart.items);
});
test("other cart edits keep preferredFulfilment", () => {
    let cart = setPreferredFulfilment(empty(), "ship");
    cart = addLine(cart, { productId: P, variantId: v(1), qty: 1 });
    cart = setCoupon(setQty(cart, v(1), 3), "a");
    assert.equal(cart.preferredFulfilment, "ship");
    assert.equal(removeLine(cart, v(1)).preferredFulfilment, "ship");
});
