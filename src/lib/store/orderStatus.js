const ORDER_STATUSES = ["pending_payment", "paid", "processing", "shipped", "ready_for_pickup", "completed", "cancelled"];

const STATUS_LABELS = {
    pending_payment: "Awaiting payment",
    paid: "Paid",
    processing: "Processing",
    shipped: "Shipped",
    ready_for_pickup: "Ready for pickup",
    completed: "Completed",
    cancelled: "Cancelled",
};

const isFlagged = (order) => Boolean(order.needsReview && order.needsReview.flag);

function nextStatuses(order) {
    const isPickup = order.fulfillment?.type === "pickup";
    switch (order.status) {
        case "pending_payment":
            // Only a flagged (held) payment can be abandoned by an admin; unflagged ones just expire.
            return isFlagged(order) ? ["cancelled"] : [];
        case "paid":
            return ["processing", "cancelled"];
        case "processing":
            return [isPickup ? "ready_for_pickup" : "shipped", "cancelled"];
        case "shipped":
        case "ready_for_pickup":
            return ["completed"];
        default:
            return [];
    }
}

function canTransition(order, to) {
    return nextStatuses(order).includes(to);
}

/**
 * Admin actions outside the status flow:
 * "mark_paid" (a flagged pending payment the admin verified in PayPal) and
 * "resolve_review" (clear the needs-review flag on any flagged order).
 * Storefront orders never offer mark_paid or resolve_review while pending: a flagged one with a
 * recorded storefront capture offers "confirm_storefront_payment" instead.
 */
function adminActions(order) {
    if (!isFlagged(order)) return [];
    if (order.status !== "pending_payment") return ["resolve_review"];
    if (order.source === "storefront") {
        return order.externalPayment?.captureId ? ["confirm_storefront_payment"] : [];
    }
    return ["mark_paid", "resolve_review"];
}

function canAdminAct(order, action) {
    return adminActions(order).includes(action);
}

module.exports = { ORDER_STATUSES, STATUS_LABELS, nextStatuses, canTransition, adminActions, canAdminAct };
