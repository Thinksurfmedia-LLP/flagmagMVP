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

function nextStatuses(order) {
    const isPickup = order.fulfillment?.type === "pickup";
    switch (order.status) {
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

module.exports = { ORDER_STATUSES, STATUS_LABELS, nextStatuses, canTransition };
