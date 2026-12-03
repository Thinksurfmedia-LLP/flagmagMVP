// PayPal capture rules (pure).

const { toCents } = require("./money.js");

const PAID_STATUSES = ["paid", "processing", "shipped", "ready_for_pickup", "completed"];
const MONEY_RE = /^\d+(\.\d{1,2})?$/;

/**
 * Decide what a capture request may do with this order.
 * @returns {"ok" | "already_paid" | "not_found" | "forbidden" | "bad_state"}
 */
function captureDecision(order, { userId, paypalOrderId } = {}) {
    if (!order) return "not_found";
    if (!userId || String(order.user) !== String(userId)) return "forbidden";
    const stored = order.paypal && order.paypal.orderId;
    if (!stored || !paypalOrderId || stored !== paypalOrderId) return "bad_state";
    if (order.status === "pending_payment") return "ok";
    if (PAID_STATUSES.includes(order.status)) return "already_paid";
    return "bad_state";
}

/** The first capture unit of a PayPal capture response, or null. */
function captureUnit(captureResponse) {
    const units = captureResponse && captureResponse.purchase_units;
    const captures = units && units[0] && units[0].payments && units[0].payments.captures;
    return (captures && captures[0]) || null;
}

/** True when the capture unit is for exactly `total` USD (status not considered). */
function amountAndCurrencyMatch(unit, total) {
    const amount = (unit && unit.amount) || {};
    const value = String(amount.value ?? "");
    if (amount.currency_code !== "USD" || !MONEY_RE.test(value)) return false;
    return toCents(value) === toCents(total);
}

const isCompleted = (captureResponse, unit) => captureResponse.status === "COMPLETED" && unit.status === "COMPLETED";
const DECLINED_CAPTURE_STATUSES = ["DECLINED", "FAILED"];

/**
 * What is wrong with a capture (or a fetched PayPal order, which has the same shape), if anything:
 * - null: paid in full;
 * - "amount_mismatch": wrong/missing amount or currency (whatever the status);
 * - "payment_declined": right amount, but PayPal DECLINED or FAILED the capture;
 * - "payment_pending": right amount, capture PENDING (or any other not-yet-final state,
 *   which is held for review rather than treated as paid or declined).
 */
function captureProblem(captureResponse, total) {
    const unit = captureUnit(captureResponse);
    if (!unit || !amountAndCurrencyMatch(unit, total)) return "amount_mismatch";
    if (isCompleted(captureResponse, unit)) return null;
    return DECLINED_CAPTURE_STATUSES.includes(unit.status) ? "payment_declined" : "payment_pending";
}

/** True when the capture COMPLETED in USD for exactly `total` dollars. */
function amountMatches(captureResponse, total) {
    return captureProblem(captureResponse, total) === null;
}

module.exports = { captureDecision, captureUnit, captureProblem, amountMatches };
