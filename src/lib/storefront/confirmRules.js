// Pure decision rules for the storefront checkout state machine. Each function
// inspects an order (plain object) and returns a decision string; no DB access.

const { toCents } = require("../store/money.js");

const PAID_STATUSES = ["paid", "processing", "shipped", "ready_for_pickup", "completed"];

const recordedCapture = (order) => order.externalPayment?.captureId || "";

/** Decision for confirm: "not_found" | "already_confirmed" | "capture_conflict" | "order_cancelled" | "bad_state" | "proceed". */
function confirmDecision(order, input) {
    if (!order) {
        return "not_found";
    }
    const captured = recordedCapture(order);
    if (PAID_STATUSES.includes(order.status)) {
        return captured === input.captureId ? "already_confirmed" : "capture_conflict";
    }
    if (order.status === "cancelled") {
        return "order_cancelled";
    }
    if (order.status !== "pending_payment") {
        return "bad_state";
    }
    if (captured && captured !== input.captureId) {
        return "capture_conflict";
    }
    return "proceed";
}

/** Amount and status check on a confirm input: "ok" | "amount_mismatch" | "payment_pending". */
function paymentCheck(order, input) {
    if (input.currency !== "USD" || toCents(input.capturedAmount) !== toCents(order.totals.total)) {
        return "amount_mismatch";
    }
    if (input.captureStatus === "PENDING") {
        return "payment_pending";
    }
    return "ok";
}

/** Decision for prepare-capture: "not_found" | "order_cancelled" | "already_captured" | "bad_state" | "extend" | "retake". */
function prepareDecision(order) {
    if (!order) {
        return "not_found";
    }
    if (order.status === "cancelled") {
        return "order_cancelled";
    }
    if (PAID_STATUSES.includes(order.status) || recordedCapture(order)) {
        return "already_captured";
    }
    if (order.status !== "pending_payment" || order.paymentFailedAt) {
        return "bad_state";
    }
    return order.reservation?.stockHeld ? "extend" : "retake";
}

/** Decision for release: "not_found" | "already_captured" | "release" | "noop". */
function releaseDecision(order) {
    if (!order) {
        return "not_found";
    }
    if (recordedCapture(order)) {
        return "already_captured";
    }
    if (order.status === "pending_payment" && order.reservation?.stockHeld) {
        return "release";
    }
    return "noop";
}

/**
 * Lines that could not be fully taken from stock. outcomes[i] = { taken, policy }.
 * Backorder lines never count as short.
 */
function shortLines(items, outcomes) {
    const lines = [];
    items.forEach((item, index) => {
        const outcome = outcomes[index];
        if (!outcome || outcome.policy === "backorder" || outcome.taken >= item.qty) {
            return;
        }
        lines.push({
            index,
            productId: String(item.product),
            variantId: String(item.variantId),
            name: item.name || "",
            requested: item.qty,
            available: outcome.taken,
        });
    });
    return lines;
}

/**
 * Units to take from stock again for each line of a paid order whose hold was released: the ordered
 * qty minus the units the order still holds (heldQty). Units a failed give-back never returned are
 * still held, so they are not taken twice.
 */
function unitsToRetake(items, heldQty = []) {
    return items.map((item, index) => Math.max(0, item.qty - (Number(heldQty[index]) || 0)));
}

/**
 * Units a paid order still needs from stock while its hold is in place: the ordered qty minus the units
 * held and the units already back-ordered. A finished hold gives 0 on every line.
 */
function unitsToFinish(items, heldQty = []) {
    return items.map((item, index) => Math.max(
        0,
        item.qty - (Number(heldQty[index]) || 0) - (Number(item.backorderedQty) || 0)
    ));
}

/** True when a hold was started but not finished (an error cut it short), so it must be resumed before use. */
function holdNeedsResume(reservation) {
    return Boolean(reservation) && reservation.stockHeld === true && reservation.holdComplete !== true;
}

/**
 * True when a failed give-back's claim could not be put back on its order (the restore matched no
 * document, or the restore itself failed). The claimed units then belong to no order and need a manual fix.
 */
function claimRestoreFailed(restoreModifiedCount) {
    return restoreModifiedCount !== 1;
}

module.exports = {
    PAID_STATUSES,
    claimRestoreFailed,
    confirmDecision,
    holdNeedsResume,
    paymentCheck,
    prepareDecision,
    releaseDecision,
    shortLines,
    unitsToFinish,
    unitsToRetake,
};
