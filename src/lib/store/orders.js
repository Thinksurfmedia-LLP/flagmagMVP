// Server-only store order helpers: numbering, pending-order reuse, stock, coupon count, emails.
import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import Counter from "@/models/Counter";
import Product from "@/models/Product";
import Coupon from "@/models/Coupon";
import { sendMail } from "@/lib/mailer";
import { buyerOrderEmail, adminOrderEmail } from "./orderEmails.js";

const REUSE_WINDOW_MS = 30 * 60 * 1000;
const STOCK_RETRIES = 3;

/** Next order number, e.g. "FM-000123". */
export async function nextOrderNumber() {
    await dbConnect();
    const counter = await Counter.findOneAndUpdate(
        { _id: "order" },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: "after" }
    ).lean();
    return "FM-" + String(counter.seq).padStart(6, "0");
}

const snapshotLine = (line) => ({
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

function orderFields({ userId, input, quote, method, giftWrapSelected, hash }) {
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
 * already holding a PayPal order) so a retry keeps the same PayPal order; otherwise create one.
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
 * Move a pending order to paid. Conditional on status, so of two concurrent captures
 * only one gets the order back; the other gets null and must not decrement or email.
 */
export async function claimPaidOrder(orderId, { captureId, userId, now = new Date() }) {
    await dbConnect();
    return Order.findOneAndUpdate(
        { _id: orderId, status: "pending_payment" },
        {
            $set: { status: "paid", paidAt: now, "paypal.captureId": captureId },
            $push: { history: { status: "paid", at: now, by: userId, note: "Payment captured" } },
        },
        { returnDocument: "after" }
    ).lean();
}

const PROBLEM_NOTES = {
    amount_mismatch: "Payment amount mismatch",
    payment_pending: "Payment pending at PayPal",
};

/**
 * Flag a capture problem ("amount_mismatch" | "payment_pending"); the order stays pending_payment.
 * Returns the flagged order, or null when it was already flagged for this reason (a retry),
 * so the caller alerts the admin only once.
 */
export async function flagPaymentProblem(orderId, { reason, captureId, userId, now = new Date() }) {
    await dbConnect();
    return Order.findOneAndUpdate(
        { _id: orderId, status: "pending_payment", "needsReview.reasons": { $ne: reason } },
        {
            $set: { "needsReview.flag": true, "paypal.captureId": captureId },
            $addToSet: { "needsReview.reasons": reason },
            $push: { history: { status: "pending_payment", at: now, by: userId, note: PROBLEM_NOTES[reason] || reason } },
        },
        { returnDocument: "after" }
    ).lean();
}

// Mongoose updateOne on a timestamped schema bumps updatedAt — the admin product-save race guard relies on it.
const variantMatch = (line, stock) => ({ _id: line.product, variants: { $elemMatch: { _id: line.variantId, stock } } });

async function takeStock(line) {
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
    return { taken: 0, policy };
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

function adminMail(order, origin) {
    const adminTo = process.env.DEMO_REQUEST_NOTIFY_EMAIL || process.env.GMAIL_USER;
    if (!adminTo) return null;
    const adminUrl = `${origin}/admin/store/orders/${order._id}`;
    return sendMail({ to: adminTo, replyTo: order.contact.email, ...adminOrderEmail(order, adminUrl) });
}

async function settleAll(order, jobs) {
    const results = await Promise.allSettled(jobs.filter(Boolean));
    for (const r of results) {
        if (r.status === "rejected") console.error(`[store/orders] email for ${order.number} failed:`, r.reason);
    }
}

/** Send the buyer and admin emails. Never throws; failures are logged. */
export async function sendOrderEmails(order, { origin }) {
    await settleAll(order, [sendMail({ to: order.contact.email, ...buyerOrderEmail(order) }), adminMail(order, origin)]);
}

/** Admin-only alert (e.g. a flagged payment). Never throws; failures are logged. */
export async function sendAdminOrderEmail(order, { origin }) {
    await settleAll(order, [adminMail(order, origin)]);
}
