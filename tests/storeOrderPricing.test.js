const test = require("node:test");
const assert = require("node:assert/strict");
const { priceOrder, cartHash } = require("../src/lib/store/orderPricing.js");
const { toCents, fromCents } = require("../src/lib/store/money.js");

const base = { coupon: null, shippingPrice: 10, giftWrapPrice: 0, taxRatePercent: 0 };
test("sums lines", () => assert.equal(priceOrder({ ...base, lines: [{ unitPrice: 19.99, qty: 3 }] }).subtotal, 59.97));
test("percent coupon rounds half-up on cents", () =>
  assert.equal(priceOrder({ ...base, lines: [{ unitPrice: 10.05, qty: 1 }], coupon: { type: "percent", value: 50 } }).discount, 5.03));
test("fixed coupon capped at subtotal; totals never negative", () => {
  const r = priceOrder({ ...base, lines: [{ unitPrice: 8, qty: 1 }], coupon: { type: "fixed", value: 25 }, taxRatePercent: 7 });
  assert.equal(r.discount, 8); assert.equal(r.taxBase, 0); assert.equal(r.tax, 0); assert.equal(r.total, 10);
});
test("tax on items after discount plus gift wrap, not shipping", () => {
  const r = priceOrder({ lines: [{ unitPrice: 19.99, qty: 1 }], coupon: null, shippingPrice: 20, giftWrapPrice: 5, taxRatePercent: 7.25 });
  assert.equal(r.taxBase, 24.99); assert.equal(r.tax, 1.81); assert.equal(r.total, 46.80);
});
test("toCents rounds half-up despite float noise; fromCents inverts", () => {
  assert.equal(toCents(1.005), 101);
  assert.equal(toCents(10.05), 1005);
  assert.equal(toCents(19.99), 1999);
  assert.equal(fromCents(5999), 59.99);
});
test("empty cart prices to shipping only", () => {
  const r = priceOrder({ ...base, lines: [] });
  assert.equal(r.subtotal, 0); assert.equal(r.total, 10);
});
test("cartHash is order-independent and sensitive to extras and qty", () => {
  const a = [{ productId: "p1", variantId: "v1", qty: 1 }, { productId: "p2", variantId: "v2", qty: 2 }];
  const b = [a[1], a[0]];
  assert.equal(cartHash(a, { x: 1 }), cartHash(b, { x: 1 }));
  assert.match(cartHash(a, {}), /^[0-9a-f]{40}$/);
  assert.notEqual(cartHash(a, { x: 1 }), cartHash(a, { x: 2 }));
  assert.notEqual(cartHash(a, {}), cartHash([{ ...a[0], qty: 2 }, a[1]], {}));
});
