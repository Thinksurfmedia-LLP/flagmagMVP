const test = require("node:test");
const assert = require("node:assert/strict");
const { ORDER_STATUSES, STATUS_LABELS, nextStatuses, canTransition } = require("../src/lib/store/orderStatus.js");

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
