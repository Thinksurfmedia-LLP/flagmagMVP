import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import { requireAuth } from "@/lib/apiAuth";
import { captureOrder } from "@/lib/paypal";
import { ok, fail, readJson, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";
import { captureDecision, captureUnit, amountMatches } from "@/lib/store/captureRules";
import {
    claimPaidOrder,
    flagAmountMismatch,
    decrementStockForOrder,
    countCouponUse,
    recordStockOutcome,
    sendOrderEmails,
} from "@/lib/store/orders";

const NOT_CONFIRMED = "Payment couldn't be confirmed — please contact us";
const DECISION_ERRORS = {
    not_found: ["Order not found", 404],
    forbidden: ["You can't pay for this order", 403],
    bad_state: ["This order can't be paid", 409],
};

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
            capture = await captureOrder(order.paypal.orderId);
        } catch (err) {
            // e.g. a retry after PayPal already captured this order: answer with the paid order if the
            // first request recorded it; never forward PayPal's error body to the client.
            console.error(`[store/capture] captureOrder failed for order ${id}:`, err);
            const latest = await Order.findById(id).lean();
            if (captureDecision(latest, { userId, paypalOrderId }) === "already_paid") return ok(latest);
            return fail(NOT_CONFIRMED, 502);
        }

        const captureId = captureUnit(capture)?.id || "";
        if (!amountMatches(capture, order.totals.total)) {
            console.error(`[store/capture] amount mismatch for order ${id} (capture ${captureId})`);
            await flagAmountMismatch(order._id, { captureId, userId });
            return fail("Payment amount mismatch — we'll contact you", 409);
        }

        // Only the request that moves pending_payment -> paid decrements stock, counts the coupon and emails.
        const paid = await claimPaidOrder(order._id, { captureId, userId });
        if (!paid) return ok(await Order.findById(id).lean());

        const outcome = await decrementStockForOrder(paid);
        await countCouponUse(paid);
        const final = await recordStockOutcome(paid._id, outcome);

        try {
            await sendOrderEmails(final, { origin: new URL(request.url).origin });
        } catch (mailErr) {
            console.error(`[store/capture] order emails failed for ${final.number}:`, mailErr);
        }
        return ok(final);
    } catch (err) {
        return handleError("capture", err);
    }
}
