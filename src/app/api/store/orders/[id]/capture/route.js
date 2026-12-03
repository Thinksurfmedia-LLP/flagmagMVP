import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import { requireAuth } from "@/lib/apiAuth";
import { captureOrder, getOrder } from "@/lib/paypal";
import { ok, fail, readJson, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";
import { captureDecision, captureUnit, captureProblem } from "@/lib/store/captureRules";
import {
    claimPaidOrder,
    flagPaymentProblem,
    markPaymentFailed,
    completePaidOrder,
    sendAdminOrderEmail,
} from "@/lib/store/orders";

const NOT_CONFIRMED = "Payment couldn't be confirmed — please contact us";
const DECLINED = "Your payment was declined — please try another payment method.";
// [message, status, code]; the code lets the client tell an amount mismatch from other 409s.
const PROBLEM_RESPONSES = {
    amount_mismatch: ["Payment amount mismatch — we'll contact you", 409, "amount_mismatch"],
    payment_pending: ["Your payment is pending with PayPal — we'll email you once it clears.", 202, "payment_pending"],
    payment_unconfirmed: [NOT_CONFIRMED, 502, "payment_unconfirmed"],
};
const DECISION_ERRORS = {
    not_found: ["Order not found", 404],
    forbidden: ["You can't pay for this order", 403],
    bad_state: ["This order can't be paid", 409],
};

const problemResponse = (reason) => {
    const [message, status, code] = PROBLEM_RESPONSES[reason];
    return fail(message, status, { code });
};

/** Flag the order, alert the admin once (never fails the request), and answer the buyer. */
async function respondToProblem(order, { reason, captureId, userId }) {
    console.error(`[store/capture] ${reason} for order ${order._id} (capture ${captureId || "none"})`);
    const flagged = await flagPaymentProblem(order._id, { reason, captureId, userId });
    if (flagged) await sendAdminOrderEmail(flagged);
    return problemResponse(reason);
}

/** PayPal declined: the order is never reused, nothing is flagged; the buyer keeps the cart and retries. */
async function respondDeclined(order, { userId, captureId }) {
    await markPaymentFailed(order._id, { userId, captureId });
    return fail(DECLINED, 402, { code: "payment_declined" });
}

/**
 * captureOrder threw. Find out what actually happened before answering:
 * returns { response } to send, or { capture } (a COMPLETED PayPal order) to settle normally.
 */
async function reconcileFailedCapture(order, { userId, paypalOrderId }) {
    // e.g. a retry after the first request already recorded the payment.
    const latest = await Order.findById(order._id).lean();
    if (captureDecision(latest, { userId, paypalOrderId }) === "already_paid") return { response: ok(latest) };

    let paypalOrder;
    try {
        paypalOrder = await getOrder(order.paypal.orderId);
    } catch (err) {
        console.error(`[store/capture] getOrder failed for order ${order._id}:`, err);
        return { response: await respondToProblem(order, { reason: "payment_unconfirmed", captureId: "", userId }) };
    }
    if (paypalOrder && paypalOrder.status === "COMPLETED") return { capture: paypalOrder };
    return { response: await respondDeclined(order, { userId, captureId: "" }) };
}

/** Act on a capture result (from captureOrder, or a COMPLETED order read back from PayPal). */
async function settleCapture(order, capture, userId) {
    const captureId = captureUnit(capture)?.id || "";
    const problem = captureProblem(capture, order.totals.total);
    if (problem === "payment_declined") return respondDeclined(order, { userId, captureId });
    if (problem) return respondToProblem(order, { reason: problem, captureId, userId });

    // Only the request that moves pending_payment -> paid decrements stock, counts the coupon and emails.
    const paid = await claimPaidOrder(order._id, { captureId, userId });
    if (!paid) return ok(await Order.findById(order._id).lean());
    // Never throws: a stock/coupon failure flags the order for review; the buyer still gets 200.
    return ok(await completePaidOrder(paid));
}

// POST capture the approved PayPal payment for an order (owner only). Idempotent.
export async function POST(request, { params }) {
    try {
        const auth = await requireAuth();
        if (!auth.authorized) return auth.response;
        const userId = auth.user.id;

        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return fail("Order not found", 404);
        const body = await readJson(request);
        const paypalOrderId = typeof body?.paypalOrderId === "string" ? body.paypalOrderId : "";

        await dbConnect();
        const order = await Order.findById(id).lean();
        const decision = captureDecision(order, { userId, paypalOrderId });
        if (decision === "already_paid") return ok(order);
        if (decision !== "ok") return fail(...DECISION_ERRORS[decision]);

        let capture;
        try {
            capture = await captureOrder(order.paypal.orderId, { requestId: `capture-${order.paypal.orderId}` });
        } catch (err) {
            // Never forward PayPal's error body to the client.
            console.error(`[store/capture] captureOrder failed for order ${id}:`, err);
            const reconciled = await reconcileFailedCapture(order, { userId, paypalOrderId });
            if (reconciled.response) return reconciled.response;
            capture = reconciled.capture;
        }
        return await settleCapture(order, capture, userId);
    } catch (err) {
        return handleError("capture", err, "Please try again");
    }
}
