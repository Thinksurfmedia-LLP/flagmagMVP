const test = require("node:test");
const assert = require("node:assert/strict");
const { buildMyOrdersFilter, myOrderStatusLabel, itemCount } = require("../src/lib/store/myOrders.js");

test("filter scopes to the user, drops failed payments and unflagged pending orders", () => {
    assert.deepEqual(buildMyOrdersFilter("u1"), {
        user: "u1",
        paymentFailedAt: null,
        $or: [{ status: { $ne: "pending_payment" } }, { "needsReview.flag": true }],
    });
});
test("flagged pending order reads as payment pending review", () => {
    assert.equal(myOrderStatusLabel({ status: "pending_payment", needsReview: { flag: true } }), "Payment pending review");
});
test("other statuses use the shared labels", () => {
    assert.equal(myOrderStatusLabel({ status: "shipped", needsReview: { flag: true } }), "Shipped");
    assert.equal(myOrderStatusLabel({ status: "paid" }), "Paid");
    assert.equal(myOrderStatusLabel({ status: "weird" }), "weird");
});
test("itemCount sums quantities and tolerates missing items", () => {
    assert.equal(itemCount({ items: [{ qty: 2 }, { qty: 3 }] }), 5);
    assert.equal(itemCount({}), 0);
});
