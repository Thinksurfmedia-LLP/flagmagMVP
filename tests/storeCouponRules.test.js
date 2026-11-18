const test = require("node:test");
const assert = require("node:assert/strict");
const { checkCoupon, couponMessage, normalizeCode, normalizeCouponInput } = require("../src/lib/store/couponRules.js");
const now = new Date("2026-11-18T12:00:00Z");
const c = { code: "SAVE10", type: "percent", value: 10, minSubtotal: 50, startsAt: null, endsAt: null, maxUses: 2, usedCount: 0, active: true };
test("null coupon -> not_found", () => assert.deepEqual(checkCoupon(null, { subtotal: 99, now }), { ok: false, reason: "not_found" }));
test("inactive", () => assert.equal(checkCoupon({ ...c, active: false }, { subtotal: 99, now }).reason, "inactive"));
test("not started / expired", () => {
  assert.equal(checkCoupon({ ...c, startsAt: new Date("2026-12-01") }, { subtotal: 99, now }).reason, "not_started");
  assert.equal(checkCoupon({ ...c, endsAt: new Date("2026-11-01") }, { subtotal: 99, now }).reason, "expired");
});
test("endsAt is inclusive up to that instant", () => {
  assert.deepEqual(checkCoupon({ ...c, endsAt: new Date(now) }, { subtotal: 99, now }), { ok: true });
});
test("min subtotal message names the amount", () => {
  assert.equal(checkCoupon(c, { subtotal: 49.99, now }).reason, "min_subtotal");
  assert.equal(couponMessage("min_subtotal", c), "This coupon needs a $50.00 subtotal");
});
test("used up", () => assert.equal(checkCoupon({ ...c, usedCount: 2 }, { subtotal: 99, now }).reason, "used_up"));
test("null maxUses is unlimited", () => assert.deepEqual(checkCoupon({ ...c, maxUses: null, usedCount: 999 }, { subtotal: 99, now }), { ok: true }));
test("valid", () => assert.deepEqual(checkCoupon(c, { subtotal: 50, now }), { ok: true }));
test("messages match copy", () => {
  assert.equal(couponMessage("not_found", c), "Coupon code not found");
  assert.equal(couponMessage("inactive", c), "This coupon is no longer active");
  assert.equal(couponMessage("not_started", c), "This coupon isn't active yet");
  assert.equal(couponMessage("expired", c), "This coupon has expired");
  assert.equal(couponMessage("used_up", c), "This coupon has been fully used");
});
test("normalizeCode uppercases and trims", () => assert.equal(normalizeCode("  save-10 "), "SAVE-10"));
test("admin input rejects bad code, percent >100, fixed <=0, endsAt before startsAt", () => {
  assert.equal(normalizeCouponInput({ code: "a!", type: "percent", value: 10 }).ok, false);
  assert.equal(normalizeCouponInput({ code: "OK1", type: "percent", value: 101 }).ok, false);
  assert.equal(normalizeCouponInput({ code: "OK1", type: "fixed", value: 0 }).ok, false);
  assert.equal(normalizeCouponInput({ code: "OK1", type: "fixed", value: 5, startsAt: "2026-12-02", endsAt: "2026-12-01" }).ok, false);
});
test("admin input applies defaults and parses dates", () => {
  const r = normalizeCouponInput({ code: " save-5 ", type: "fixed", value: "5", startsAt: "2026-12-01", endsAt: "" });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { code: "SAVE-5", type: "fixed", value: 5, minSubtotal: 0, startsAt: new Date("2026-12-01"), endsAt: null, maxUses: null, active: true });
});
test("admin input rejects invalid date, bad maxUses, negative minSubtotal", () => {
  const ok = { code: "OK1", type: "fixed", value: 5 };
  assert.equal(normalizeCouponInput({ ...ok, startsAt: "nope" }).ok, false);
  assert.equal(normalizeCouponInput({ ...ok, maxUses: 0 }).ok, false);
  assert.equal(normalizeCouponInput({ ...ok, maxUses: 1.5 }).ok, false);
  assert.equal(normalizeCouponInput({ ...ok, minSubtotal: -1 }).ok, false);
  assert.equal(normalizeCouponInput({ ...ok, maxUses: "3" }).value.maxUses, 3);
});

test("admin input: percent must be at least 1", () => {
  assert.equal(normalizeCouponInput({ code: "OK1", type: "percent", value: 0.5 }).ok, false);
  assert.equal(normalizeCouponInput({ code: "OK1", type: "percent", value: 0 }).ok, false);
  assert.equal(normalizeCouponInput({ code: "OK1", type: "percent", value: 1 }).ok, true);
  assert.equal(normalizeCouponInput({ code: "OK1", type: "percent", value: 100 }).ok, true);
  assert.match(normalizeCouponInput({ code: "OK1", type: "percent", value: 0.5 }).error, /between 1 and 100/);
});
