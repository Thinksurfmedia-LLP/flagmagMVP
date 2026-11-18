const test = require("node:test");
const assert = require("node:assert/strict");
const { captureDecision, amountMatches } = require("../src/lib/store/captureRules.js");

const USER = "u".repeat(24);
const order = (over = {}) => ({ user: USER, status: "pending_payment", paypal: { orderId: "PP-1" }, ...over });
const ctx = (over = {}) => ({ userId: USER, paypalOrderId: "PP-1", ...over });

test("captureDecision: a missing order is not_found", () => {
    assert.equal(captureDecision(null, ctx()), "not_found");
});

test("captureDecision: another user's order is forbidden", () => {
    assert.equal(captureDecision(order(), ctx({ userId: "x".repeat(24) })), "forbidden");
});

test("captureDecision: compares the user id as a string (ObjectId-like values)", () => {
    const objectIdLike = { toString: () => USER };
    assert.equal(captureDecision(order({ user: objectIdLike }), ctx()), "ok");
});

test("captureDecision: a pending order with the matching PayPal id is ok", () => {
    assert.equal(captureDecision(order(), ctx()), "ok");
});

test("captureDecision: a paid order with the same PayPal id is already_paid", () => {
    assert.equal(captureDecision(order({ status: "paid" }), ctx()), "already_paid");
});

test("captureDecision: an order already moved past paid is already_paid", () => {
    for (const status of ["processing", "shipped", "ready_for_pickup", "completed"]) {
        assert.equal(captureDecision(order({ status }), ctx()), "already_paid", status);
    }
});

test("captureDecision: a different or missing PayPal id is bad_state", () => {
    assert.equal(captureDecision(order(), ctx({ paypalOrderId: "PP-2" })), "bad_state");
    assert.equal(captureDecision(order({ status: "paid" }), ctx({ paypalOrderId: "PP-2" })), "bad_state");
    assert.equal(captureDecision(order(), ctx({ paypalOrderId: "" })), "bad_state");
    assert.equal(captureDecision(order({ paypal: {} }), ctx({ paypalOrderId: "" })), "bad_state");
});

test("captureDecision: a cancelled order is bad_state", () => {
    assert.equal(captureDecision(order({ status: "cancelled" }), ctx()), "bad_state");
});

const capture = ({ value = "46.80", currency = "USD", status = "COMPLETED", captureStatus = "COMPLETED" } = {}) => ({
    id: "PP-1",
    status,
    purchase_units: [{ payments: { captures: [{ id: "CAP-1", status: captureStatus, amount: { currency_code: currency, value } }] } }],
});

test("amountMatches: \"46.80\" matches a total of 46.8", () => {
    assert.equal(amountMatches(capture(), 46.8), true);
});

test("amountMatches: a different value is false", () => {
    assert.equal(amountMatches(capture({ value: "46.79" }), 46.8), false);
});

test("amountMatches: a different currency is false", () => {
    assert.equal(amountMatches(capture({ currency: "EUR" }), 46.8), false);
});

test("amountMatches: a PENDING capture is false", () => {
    assert.equal(amountMatches(capture({ captureStatus: "PENDING" }), 46.8), false);
    assert.equal(amountMatches(capture({ status: "PENDING" }), 46.8), false);
});

test("amountMatches: a malformed response is false", () => {
    assert.equal(amountMatches(null, 46.8), false);
    assert.equal(amountMatches({ status: "COMPLETED" }, 46.8), false);
    assert.equal(amountMatches(capture({ value: "abc" }), 46.8), false);
});

const { captureProblem } = require("../src/lib/store/captureRules.js");

test("captureProblem: a COMPLETED capture for the right USD amount has no problem", () => {
    assert.equal(captureProblem(capture(), 46.8), null);
});

test("captureProblem: a PENDING capture with the right amount is payment_pending", () => {
    assert.equal(captureProblem(capture({ captureStatus: "PENDING" }), 46.8), "payment_pending");
    assert.equal(captureProblem(capture({ status: "PENDING" }), 46.8), "payment_pending");
});

test("captureProblem: a DECLINED or FAILED capture with the right amount is payment_declined", () => {
    assert.equal(captureProblem(capture({ captureStatus: "DECLINED" }), 46.8), "payment_declined");
    assert.equal(captureProblem(capture({ captureStatus: "FAILED" }), 46.8), "payment_declined");
    assert.equal(captureProblem(capture({ status: "COMPLETED", captureStatus: "DECLINED" }), 46.8), "payment_declined");
});

test("captureProblem: a declined capture for the wrong amount is still amount_mismatch", () => {
    assert.equal(captureProblem(capture({ value: "1.00", captureStatus: "DECLINED" }), 46.8), "amount_mismatch");
    assert.equal(captureProblem(capture({ currency: "EUR", captureStatus: "FAILED" }), 46.8), "amount_mismatch");
});

test("captureProblem: a GET-order response that COMPLETED is read the same way as a capture response", () => {
    const fetched = { ...capture(), intent: "CAPTURE" };
    assert.equal(captureProblem(fetched, 46.8), null);
});

test("captureProblem: a wrong amount or currency is amount_mismatch, even when pending", () => {
    assert.equal(captureProblem(capture({ value: "46.79" }), 46.8), "amount_mismatch");
    assert.equal(captureProblem(capture({ currency: "EUR" }), 46.8), "amount_mismatch");
    assert.equal(captureProblem(capture({ value: "1.00", captureStatus: "PENDING" }), 46.8), "amount_mismatch");
});

test("captureProblem: a malformed response is amount_mismatch", () => {
    assert.equal(captureProblem(null, 46.8), "amount_mismatch");
    assert.equal(captureProblem({ status: "COMPLETED" }, 46.8), "amount_mismatch");
});
