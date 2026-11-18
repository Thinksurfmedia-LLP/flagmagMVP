const { STATUS_LABELS } = require("./orderStatus");

const MY_ORDERS_LIMIT = 50;

/** Filter for a customer's own orders: no unpaid checkouts (unless held for review) and no declined payments. */
function buildMyOrdersFilter(userId) {
    return {
        user: userId,
        paymentFailedAt: null,
        $or: [{ status: { $ne: "pending_payment" } }, { "needsReview.flag": true }],
    };
}

/** Customer-facing status text; a held payment reads as pending review. */
function myOrderStatusLabel(order) {
    if (order.status === "pending_payment" && order.needsReview && order.needsReview.flag) {
        return "Payment pending review";
    }
    return STATUS_LABELS[order.status] || order.status;
}

const itemCount = (order) => (order.items || []).reduce((sum, line) => sum + (Number(line.qty) || 0), 0);

module.exports = { buildMyOrdersFilter, myOrderStatusLabel, itemCount, MY_ORDERS_LIMIT };
