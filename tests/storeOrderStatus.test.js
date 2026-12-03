const test = require("node:test");
const assert = require("node:assert/strict");
const { ORDER_STATUSES, STATUS_LABELS, nextStatuses, canTransition, adminActions, canAdminAct } = require("../src/lib/store/orderStatus.js");

test("status list and labels", () => {
    assert.deepEqual(ORDER_STATUSES, ["pending_payment", "paid", "processing", "shipped", "ready_for_pickup", "completed", "cancelled"]);
    assert.equal(STATUS_LABELS.pending_payment, "Awaiting payment");
    assert.equal(STATUS_LABELS.ready_for_pickup, "Ready for pickup");
    assert.deepEqual(Object.keys(STATUS_LABELS), ORDER_STATUSES);
});
test("ship order path", () => {
    const o = { status: "processing", fulfillment: { type: "ship" } };
    assert.deepEqual(nextStatuses(o), ["shipped", "cancelled"]);
    assert.equal(canTransition(o, "ready_for_pickup"), false);
    assert.equal(canTransition(o, "shipped"), true);
});
test("pickup order path", () => {
    assert.deepEqual(nextStatuses({ status: "processing", fulfillment: { type: "pickup" } }), ["ready_for_pickup", "cancelled"]);
});
test("shipped and ready_for_pickup complete", () => {
    assert.deepEqual(nextStatuses({ status: "shipped", fulfillment: { type: "ship" } }), ["completed"]);
    assert.deepEqual(nextStatuses({ status: "ready_for_pickup", fulfillment: { type: "pickup" } }), ["completed"]);
});
test("terminal + pending", () => {
    assert.deepEqual(nextStatuses({ status: "completed", fulfillment: { type: "ship" } }), []);
    assert.deepEqual(nextStatuses({ status: "cancelled", fulfillment: { type: "ship" } }), []);
    assert.deepEqual(nextStatuses({ status: "pending_payment", fulfillment: { type: "ship" } }), []);
    assert.deepEqual(nextStatuses({ status: "paid", fulfillment: { type: "ship" } }), ["processing", "cancelled"]);
});
test("unknown status has no transitions", () => {
    assert.deepEqual(nextStatuses({ status: "bogus", fulfillment: { type: "ship" } }), []);
});
test("every status has a label", () => {
    for (const s of ORDER_STATUSES) assert.ok(STATUS_LABELS[s], `missing label for ${s}`);
});

const flagged = (status) => ({ status, fulfillment: { type: "ship" }, needsReview: { flag: true, reasons: ["payment_pending"] } });

test("an unflagged pending order still has no transitions or admin actions", () => {
    const o = { status: "pending_payment", fulfillment: { type: "ship" }, needsReview: { flag: false, reasons: [] } };
    assert.deepEqual(nextStatuses(o), []);
    assert.deepEqual(adminActions(o), []);
    assert.equal(canAdminAct(o, "mark_paid"), false);
    assert.equal(canTransition(o, "cancelled"), false);
});

test("a flagged pending order can be cancelled, marked paid or resolved", () => {
    const o = flagged("pending_payment");
    assert.deepEqual(nextStatuses(o), ["cancelled"]);
    assert.equal(canTransition(o, "cancelled"), true);
    assert.equal(canTransition(o, "paid"), false, "paid only through mark_paid");
    assert.deepEqual(adminActions(o), ["mark_paid", "resolve_review"]);
    assert.equal(canAdminAct(o, "mark_paid"), true);
});

test("mark_paid is only for flagged pending orders", () => {
    for (const status of ["paid", "processing", "shipped", "completed", "cancelled"]) {
        assert.equal(canAdminAct(flagged(status), "mark_paid"), false, status);
    }
});

test("resolve_review is allowed for any flagged order and no unflagged one", () => {
    for (const status of ["pending_payment", "paid", "processing", "completed", "cancelled"]) {
        assert.equal(canAdminAct(flagged(status), "resolve_review"), true, status);
        assert.equal(canAdminAct({ status, fulfillment: { type: "ship" } }, "resolve_review"), false, status);
    }
});

test("flagging doesn't change the normal flow of a paid order", () => {
    assert.deepEqual(nextStatuses(flagged("paid")), ["processing", "cancelled"]);
    assert.deepEqual(adminActions(flagged("paid")), ["resolve_review"]);
});

test("unknown admin actions are refused", () => {
    assert.equal(canAdminAct(flagged("pending_payment"), "refund"), false);
});
