const test = require("node:test");
const assert = require("node:assert/strict");
const { adminActions, canAdminAct } = require("../src/lib/store/orderStatus.js");

const storefrontPending = (over = {}) => ({
    status: "pending_payment",
    source: "storefront",
    fulfillment: { type: "ship" },
    needsReview: { flag: true, reasons: ["payment_pending"] },
    externalPayment: { captureId: "CAP-123" },
    ...over,
});

test("storefront flagged pending order with a recorded capture offers confirm_storefront_payment", () => {
    const o = storefrontPending();
    assert.deepEqual(adminActions(o), ["confirm_storefront_payment"]);
    assert.equal(canAdminAct(o, "confirm_storefront_payment"), true);
});

test("storefront flagged pending order without a capture offers nothing", () => {
    const o = storefrontPending({ externalPayment: { captureId: "" } });
    assert.deepEqual(adminActions(o), []);
    assert.equal(canAdminAct(o, "confirm_storefront_payment"), false);
    assert.equal(canAdminAct(o, "mark_paid"), false);
});

test("storefront pending order that is not flagged offers nothing", () => {
    const o = storefrontPending({ needsReview: { flag: false, reasons: [] } });
    assert.deepEqual(adminActions(o), []);
});

test("storefront pending order never offers mark_paid or resolve_review", () => {
    const o = storefrontPending({ externalPayment: { captureId: "" } });
    assert.equal(canAdminAct(o, "mark_paid"), false);
    assert.equal(canAdminAct(o, "resolve_review"), false);
});

test("non-storefront flagged pending order keeps mark_paid and resolve_review", () => {
    const o = { status: "pending_payment", source: "flagmag", fulfillment: { type: "ship" }, needsReview: { flag: true, reasons: ["amount_mismatch"] } };
    assert.deepEqual(adminActions(o), ["mark_paid", "resolve_review"]);
    assert.equal(canAdminAct(o, "confirm_storefront_payment"), false);
});

test("order with no source field is treated as a FlagMag order", () => {
    const o = { status: "pending_payment", fulfillment: { type: "ship" }, needsReview: { flag: true, reasons: [] } };
    assert.deepEqual(adminActions(o), ["mark_paid", "resolve_review"]);
});

test("flagged paid storefront order offers only resolve_review", () => {
    const o = storefrontPending({ status: "paid", paidAt: new Date() });
    assert.deepEqual(adminActions(o), ["resolve_review"]);
    assert.equal(canAdminAct(o, "confirm_storefront_payment"), false);
});

test("confirm_storefront_payment is refused for unflagged and non-storefront orders", () => {
    assert.equal(canAdminAct({ status: "pending_payment", source: "storefront", needsReview: { flag: false }, externalPayment: { captureId: "X" } }, "confirm_storefront_payment"), false);
    assert.equal(canAdminAct({ status: "pending_payment", source: "flagmag", needsReview: { flag: true }, externalPayment: { captureId: "X" } }, "confirm_storefront_payment"), false);
});
