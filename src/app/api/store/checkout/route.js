import { after } from "next/server";
import { requireAuth } from "@/lib/apiAuth";
import { createOrder } from "@/lib/paypal";
import { releaseExpiredReservations } from "@/lib/storefront/orders";
import { ok, fail, readJson, handleError } from "@/lib/store/apiResponse";
import { getStoreSettings } from "@/lib/store/settings";
import { loadQuote } from "@/lib/store/quoteLoader";
import { normalizeCheckoutInput } from "@/lib/store/checkoutInput";
import { createRateLimiter } from "@/lib/store/rateLimit";
import { cartHash } from "@/lib/store/orderPricing";
import { createOrReusePendingOrder, attachPayPalOrder } from "@/lib/store/orders";

// In-memory, per process: 10 checkout attempts per user per 10 minutes.
const limiter = createRateLimiter({ limit: 10, windowMs: 10 * 60 * 1000 });

/** The first reason the quote can't be paid, or "". */
function quoteProblem(quote, couponCode) {
    const bad = quote.lines.find((l) => l.error);
    if (bad) return bad.name ? `${bad.name}: ${bad.error}` : bad.error;
    if (quote.methodError) return quote.methodError;
    if (couponCode && quote.coupon && quote.coupon.ok === false) return quote.coupon.message;
    if (!(quote.totals.total > 0)) return "Order total must be more than $0.00";
    return "";
}

// POST create (or reuse) a pending order and its PayPal order (logged in)
export async function POST(request) {
    try {
        after(() => releaseExpiredReservations({ limit: 20 }).catch(() => {}));
        const auth = await requireAuth();
        if (!auth.authorized) return auth.response;
        const userId = auth.user.id;
        if (!limiter.hit(String(userId))) return fail("Too many checkout attempts — try again in a few minutes", 429);

        const body = await readJson(request);
        if (!body || typeof body !== "object") return fail("Invalid request", 400);

        const settings = await getStoreSettings();
        const methodId = typeof body.shippingMethodId === "string" ? body.shippingMethodId : "";
        const method = settings.shippingMethods.find((m) => m.active && String(m._id) === methodId);
        if (!method) return fail("Choose a shipping method", 400);

        const input = normalizeCheckoutInput(body, { methodType: method.type });
        if (!input.ok) return fail(input.error, 400);
        const v = input.value;

        const quote = await loadQuote({
            items: v.items,
            couponCode: v.couponCode,
            shippingMethodId: v.shippingMethodId,
            taxState: v.address?.state || v.pickup?.state,
            giftWrap: v.giftWrap,
        });
        const problem = quoteProblem(quote, v.couponCode);
        if (problem) return fail(problem, 400);

        const hash = cartHash(v.items, {
            couponCode: v.couponCode,
            shippingMethodId: v.shippingMethodId,
            giftWrap: v.giftWrap,
            address: v.address,
            pickup: v.pickup,
        });
        const order = await createOrReusePendingOrder({
            userId,
            input: v,
            quote,
            method,
            giftWrapSelected: v.giftWrap && settings.giftWrap.enabled,
            hash,
        });

        let paypalOrderId = order.paypal?.orderId;
        if (!paypalOrderId) {
            try {
                const paypalOrder = await createOrder({ amount: order.totals.total, referenceId: String(order._id) });
                paypalOrderId = paypalOrder.id;
            } catch (err) {
                // Never forward PayPal's error body to the client.
                console.error("[store/checkout] PayPal createOrder failed:", err);
                return fail("Could not start the payment. Please try again shortly.", 502);
            }
            await attachPayPalOrder(order._id, paypalOrderId);
        }

        return ok({ orderId: String(order._id), paypalOrderId, totals: order.totals });
    } catch (err) {
        return handleError("checkout", err, "Please try again");
    }
}
