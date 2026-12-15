// Server-only store order helpers: numbering, pending-order reuse, payment claim/flags,
// the post-payment pipeline (stock, coupon count, emails).
import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import Counter from "@/models/Counter";
import Product from "@/models/Product";
import Coupon from "@/models/Coupon";
import { sendMail } from "@/lib/mailer";
import { buyerOrderEmail, adminOrderEmail } from "./orderEmails.js";

const REUSE_WINDOW_MS = 30 * 60 * 1000;
const STOCK_RETRIES = 3;

/** Next order number, e.g. "FM-000123". Storefront orders pass their own counter id and prefix. */
export async function nextOrderNumber(counterId = "order", prefix = "FM-") {
    await dbConnect();
    const counter = await Counter.findOneAndUpdate(
        { _id: counterId },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: "after" }
    ).lean();
    return prefix + String(counter.seq).padStart(6, "0");
}

export const snapshotLine = (line) => ({
    product: line.productId,
    variantId: line.variantId,
    name: line.name,
    slug: line.slug,
    image: line.image,
    sku: line.sku,
    size: line.size,
    color: line.color,
    unitPrice: line.unitPrice,
    qty: line.qty,
    backorderedQty: 0,
});

export function orderFields({ userId, input, quote, method, giftWrapSelected, hash }) {
    const t = quote.totals;
    return {
        user: userId,
        contact: input.contact,
        items: quote.lines.map(snapshotLine),
        fulfillment: {
            type: method.type,
            methodId: String(method._id),
            methodName: method.name,
            price: t.shipping,
            address: input.address,
            pickup: input.pickup,
        },
        giftWrap: { selected: giftWrapSelected, price: t.giftWrap },
        coupon: quote.coupon && quote.coupon.ok
            ? { code: quote.coupon.code, type: quote.coupon.type, value: quote.coupon.value, discount: t.discount }
            : null,
        totals: {
            subtotal: t.subtotal,
            discount: t.discount,
            giftWrap: t.giftWrap,
            shipping: t.shipping,
            taxRate: quote.taxRatePercent,
            tax: t.tax,
            total: t.total,
        },
        cartHash: hash,
    };
}

/**
 * Reuse this user's pending order for the same cart (same hash and total, under 30 min old,
 * already holding a PayPal order, never declined) so a retry keeps the same PayPal order;
 * otherwise create one.
 * A new order has no paypal.orderId yet — the caller creates the PayPal order and stores it.
 */
export async function createOrReusePendingOrder({ userId, input, quote, method, giftWrapSelected, hash, now = new Date() }) {
    await dbConnect();
    const reused = await Order.findOneAndUpdate(
        {
            user: userId,
            cartHash: hash,
            status: "pending_payment",
            "totals.total": quote.totals.total,
            "paypal.orderId": { $nin: [null, ""] },
            // Never hand back a PayPal order that was already captured or flagged.
            "paypal.captureId": { $in: [null, ""] },
            "needsReview.flag": { $ne: true },
            // A declined PayPal order can't be paid again; the retry gets a fresh one.
            paymentFailedAt: null,
            createdAt: { $gte: new Date(now.getTime() - REUSE_WINDOW_MS) },
        },
        // Contact isn't part of the cart hash; keep the latest the buyer typed.
        { $set: { contact: input.contact } },
        { returnDocument: "after", sort: { createdAt: -1 } }
    ).lean();
    if (reused) return reused;

    const number = await nextOrderNumber();
    const order = await Order.create({
        ...orderFields({ userId, input, quote, method, giftWrapSelected, hash }),
        number,
        status: "pending_payment",
        history: [{ status: "pending_payment", at: now, by: userId, note: "Checkout started" }],
    });
    return order.toObject();
}

/** Store the PayPal order id on a freshly created order. */
export async function attachPayPalOrder(orderId, paypalOrderId) {
    await Order.updateOne({ _id: orderId }, { $set: { "paypal.orderId": paypalOrderId } });
}

/**
 * Move a pending order to paid. Conditional on status, so of two concurrent captures (or a capture
 * and an admin "mark paid") only one gets the order back; the other gets null and must not run
 * completePaidOrder. Without a captureId (admin mark-paid) the stored capture id is kept.
 */
export async function claimPaidOrder(orderId, { captureId, userId, note = "Payment captured", now = new Date() }) {
    await dbConnect();
    const set = { status: "paid", paidAt: now, ...(captureId ? { "paypal.captureId": captureId } : {}) };
    return Order.findOneAndUpdate(
        { _id: orderId, status: "pending_payment" },
        { $set: set, $push: { history: { status: "paid", at: now, by: userId, note } } },
        { returnDocument: "after" }
    ).lean();
}

/**
 * PayPal declined the payment: mark the pending order so it is never reused (the buyer's retry
 * creates a fresh PayPal order). Not a review case: nothing was taken.
 */
export async function markPaymentFailed(orderId, { userId, captureId = "", now = new Date() }) {
    await dbConnect();
    const note = captureId ? `Payment declined by PayPal (capture ${captureId})` : "Payment declined by PayPal";
    await Order.updateOne(
        // Only the first decline is recorded; a repeated capture attempt doesn't add history.
        { _id: orderId, status: "pending_payment", paymentFailedAt: null },
        { $set: { paymentFailedAt: now }, $push: { history: { status: "pending_payment", at: now, by: userId, note } } }
    );
}

const PROBLEM_NOTES = {
    amount_mismatch: "Payment amount mismatch",
    payment_pending: "Payment pending at PayPal",
    payment_unconfirmed: "PayPal capture failed and the PayPal order couldn't be read — result unknown",
};

/**
 * Flag a payment problem ("amount_mismatch" | "payment_pending" | "payment_unconfirmed");
 * the order stays pending_payment.
 * Returns the flagged order, or null when it was already flagged for this reason (a retry),
 * so the caller alerts the admin only once.
 */
export async function flagPaymentProblem(orderId, { reason, captureId, userId, now = new Date() }) {
    await dbConnect();
    return Order.findOneAndUpdate(
        { _id: orderId, status: "pending_payment", "needsReview.reasons": { $ne: reason } },
        {
            // No capture id when PayPal gave none (payment_unconfirmed): keep whatever is stored.
            $set: { "needsReview.flag": true, ...(captureId ? { "paypal.captureId": captureId } : {}) },
            $addToSet: { "needsReview.reasons": reason },
            $push: { history: { status: "pending_payment", at: now, by: userId, note: PROBLEM_NOTES[reason] || reason } },
        },
        { returnDocument: "after" }
    ).lean();
}

// Mongoose updateOne on a timestamped schema bumps updatedAt — the admin product-save race guard relies on it.
const variantMatch = (line, stock) => ({ _id: line.product, variants: { $elemMatch: { _id: line.variantId, stock } } });

export async function takeStock(line) {
    const qty = line.qty;
    const full = await Product.updateOne(variantMatch(line, { $gte: qty }), { $inc: { "variants.$.stock": -qty } });
    if (full.matchedCount === 1) return { taken: qty, policy: null };

    let policy = "stop";
    for (let attempt = 0; attempt < STOCK_RETRIES; attempt++) {
        const product = await Product.findOne(
            { _id: line.product, "variants._id": line.variantId },
            { soldOutPolicy: 1, "variants.$": 1 }
        ).lean();
        // Product or variant gone: nothing to take; treated as "stop" so the order is flagged.
        if (!product || !product.variants || !product.variants[0]) return { taken: 0, policy: "stop" };
        policy = product.soldOutPolicy || "stop";
        const stock = Math.max(0, Number(product.variants[0].stock) || 0);
        if (stock === 0) return { taken: 0, policy };
        const take = Math.min(stock, qty);
        // Matching the exact stock we read makes this a compare-and-swap; it never goes below 0.
        const res = await Product.updateOne(variantMatch(line, stock), { $inc: { "variants.$.stock": -take } });
        if (res.matchedCount === 1) return { taken: take, policy };
    }
    console.error(`[store/orders] stock update for product ${line.product} variant ${line.variantId} lost ${STOCK_RETRIES} races; nothing taken`);
    return { taken: 0, policy };
}

/** Put back units previously taken for a line (a released storefront hold). No-op when qty is not positive. */
export async function giveBackStock(line, qty) {
    if (!(qty > 0)) return;
    await dbConnect();
    await Product.updateOne(
        { _id: line.product, "variants._id": line.variantId },
        { $inc: { "variants.$.stock": qty } }
    );
}

/**
 * Decrement stock for every line. Returns the back-ordered quantity per line (by index)
 * and whether a "stop" product came up short (oversold).
 */
export async function decrementStockForOrder(order) {
    await dbConnect();
    const backordered = [];
    let oversold = false;
    for (const line of order.items) {
        const { taken, policy } = await takeStock(line);
        const short = line.qty - taken;
        backordered.push(short);
        if (short > 0 && policy !== "backorder") oversold = true;
    }
    return { backordered, oversold };
}

/** Count one use of the order's coupon. */
export async function countCouponUse(order) {
    if (!order.coupon || !order.coupon.code) return;
    await dbConnect();
    await Coupon.updateOne({ code: order.coupon.code }, { $inc: { usedCount: 1 } });
}

/** Save the stock outcome (back-ordered quantities, oversold flag) and return the updated order. */
export async function recordStockOutcome(orderId, { backordered, oversold }) {
    await dbConnect();
    const set = {};
    backordered.forEach((n, i) => {
        if (n > 0) set[`items.${i}.backorderedQty`] = n;
    });
    const update = oversold
        ? { $set: { ...set, "needsReview.flag": true }, $addToSet: { "needsReview.reasons": "oversold" } }
        : { $set: set };
    return Order.findByIdAndUpdate(orderId, update, { returnDocument: "after" }).lean();
}

/**
 * Admin order link, from the configured STORE_SITE_URL only — never from the request's Host
 * header, which a client controls. "" (no link in the email) when it isn't configured.
 */
function adminOrderUrl(order) {
    const site = String(process.env.STORE_SITE_URL || "").trim().replace(/\/+$/, "");
    return site ? `${site}/admin/store/orders/${order._id}` : "";
}

function adminMail(order) {
    const adminTo = process.env.DEMO_REQUEST_NOTIFY_EMAIL || process.env.GMAIL_USER;
    if (!adminTo) return null;
    return sendMail({ to: adminTo, replyTo: order.contact.email, ...adminOrderEmail(order, adminOrderUrl(order)) });
}

/** Run the email jobs (thunks) and log failures. Never throws, even when building a message throws. */
async function settleAll(order, jobs) {
    const results = await Promise.allSettled(jobs.map((job) => Promise.resolve().then(job)));
    for (const r of results) {
        if (r.status === "rejected") console.error(`[store/orders] email for ${order.number} failed:`, r.reason);
    }
}

/** Send the buyer and admin emails. Never throws; failures are logged. */
export async function sendOrderEmails(order) {
    await settleAll(order, [() => sendMail({ to: order.contact.email, ...buyerOrderEmail(order) }), () => adminMail(order)]);
}

/** Admin-only alert (e.g. a flagged payment). Never throws; failures are logged. */
export async function sendAdminOrderEmail(order) {
    await settleAll(order, [() => adminMail(order)]);
}

/** Flag a paid order whose stock/coupon bookkeeping failed. Returns the flagged order; never throws. */
async function flagFulfilmentError(order) {
    const reasons = [...new Set([...(order.needsReview?.reasons || []), "fulfilment_error"])];
    const flaggedCopy = { ...order, needsReview: { flag: true, reasons } };
    try {
        const saved = await Order.findByIdAndUpdate(
            order._id,
            { $set: { "needsReview.flag": true }, $addToSet: { "needsReview.reasons": "fulfilment_error" } },
            { returnDocument: "after" }
        ).lean();
        return saved || flaggedCopy;
    } catch (err) {
        console.error(`[store/orders] couldn't flag ${order.number} for review:`, err);
        return flaggedCopy;
    }
}

/**
 * Everything that follows a successful pending_payment -> paid claim (PayPal capture or admin
 * "mark paid"): decrement stock, count the coupon use, record back-orders/oversell, then email the
 * buyer and the admin. Call it only with the order claimPaidOrder returned, so it runs once.
 * Never throws: the buyer has paid, so a bookkeeping failure flags the order "fulfilment_error"
 * for a manual check (the admin email then says so) instead of failing the request.
 */
export async function completePaidOrder(paid) {
    let final;
    try {
        const outcome = await decrementStockForOrder(paid);
        await countCouponUse(paid);
        final = (await recordStockOutcome(paid._id, outcome)) || paid;
    } catch (err) {
        console.error(`[store/orders] stock/coupon update failed for paid order ${paid.number}:`, err);
        final = await flagFulfilmentError(paid);
    }
    await sendOrderEmails(final);
    return final;
}
