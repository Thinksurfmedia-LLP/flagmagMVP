// Storefront orders: hold stock at reserve time, prepare the hold for PayPal capture,
// record and confirm the capture, release holds, and expire abandoned holds.
// Server-only. Every query is scoped to the storefront except the expiry scan.
// This module never calls PayPal: xFlag owns the money movement.
import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import { getStoreSettings } from "@/lib/store/settings";
import { normalizeCheckoutInput } from "@/lib/store/checkoutInput";
import { loadQuote } from "@/lib/store/quoteLoader";
import { cartHash } from "@/lib/store/orderPricing";
import {
    nextOrderNumber,
    orderFields,
    takeStock,
    giveBackStock,
    claimPaidOrder,
    flagPaymentProblem,
    recordStockOutcome,
    sendAdminOrderEmail,
} from "@/lib/store/orders";
import { sellableIds } from "@/lib/storefront/catalog";
import { normalizeReserveExtras, normalizeConfirmInput } from "@/lib/storefront/input";
import { amountOwed } from "@/lib/storefront/ledger";
import {
    absolutizeUrl,
    assetBase,
    toReservationView,
    toCustomerOrderSummary,
    toCustomerOrderDetail,
    customerOrdersFilter,
} from "@/lib/storefront/shapes";
import {
    claimRestoreFailed,
    confirmDecision,
    holdNeedsResume,
    paymentCheck,
    prepareDecision,
    releaseDecision,
    shortLines,
    unitsToFinish,
    unitsToRetake,
} from "@/lib/storefront/confirmRules";
import { StorefrontError } from "@/lib/storefront/errors";
import { toCents } from "@/lib/store/money";

const CUSTOMER_HOLD_CAP = 3;
const CAPTURE_GRACE_MS = 10 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DEFAULT_RESERVATION_MINUTES = 15;
const DEFAULT_MAX_ACTIVE_HOLDS = 200;
const EXPIRY_BATCH_LIMIT = 20;
const CUSTOMER_ORDER_LIMIT = 50;
const PREPARE_PASSES = 2;
const CONFIRM_PASSES = 3;
const HEX24_RE = /^[a-f0-9]{24}$/i;
const UNCAPTURED = { $in: ["", null] };

const reasonView = (order) => toReservationView(order, assetBase());

/** Filter for holds that still own stock and wait for a capture, for one storefront. */
function activeHoldFilter(storefrontId) {
    return {
        source: "storefront",
        storefront: storefrontId,
        status: "pending_payment",
        "reservation.stockHeld": true,
        "externalPayment.captureId": UNCAPTURED,
    };
}

/** Storefront order by id, or null. Non-hex ids are "not found" rather than a cast error. */
async function loadScoped(sf, orderId) {
    if (!HEX24_RE.test(String(orderId))) return null;
    return Order.findOne({ _id: orderId, storefront: sf._id, source: "storefront" }).lean();
}

function quoteProblem(quote) {
    const bad = quote.lines.find((line) => line.error);
    if (bad) return bad.name ? `${bad.name}: ${bad.error}` : bad.error;
    if (quote.methodError) return quote.methodError;
    if (!(quote.totals.total > 0)) return "Order total must be more than $0.00";
    return "";
}

function isIdempotencyDuplicate(err) {
    return Boolean(err) && err.code === 11000 && Boolean(err.keyPattern) && "idempotencyKey" in err.keyPattern;
}

/** The order already created for this idempotency key, or null. Another customer's key is a conflict. */
async function findReuse(sf, idempotencyKey, customerId) {
    const existing = await Order.findOne({ storefront: sf._id, idempotencyKey }).lean();
    if (!existing) return null;
    if (existing.storefrontCustomer?.id !== customerId) {
        throw new StorefrontError("idempotency_conflict", 409, "This checkout belongs to another customer");
    }
    return existing;
}

async function assertHoldCapacity(sf, customerId) {
    const filter = activeHoldFilter(sf._id);
    const customerHolds = await Order.countDocuments({ ...filter, "storefrontCustomer.id": customerId });
    if (customerHolds >= CUSTOMER_HOLD_CAP) {
        throw new StorefrontError(
            "too_many_reservations",
            429,
            "You have too many checkouts in progress — finish one or wait a few minutes"
        );
    }
    const storeHolds = await Order.countDocuments(filter);
    if (storeHolds >= (sf.maxActiveHolds || DEFAULT_MAX_ACTIVE_HOLDS)) {
        throw new StorefrontError("store_busy", 429, "The store is busy — please try again in a few minutes");
    }
}

async function findActiveMethod(body) {
    const settings = await getStoreSettings();
    const methodId = typeof body.shippingMethodId === "string" ? body.shippingMethodId : "";
    const method = settings.shippingMethods.find((m) => m.active && String(m._id) === methodId);
    if (!method) throw new StorefrontError("invalid_input", 400, "Choose a shipping method");
    return { settings, method };
}

const HOLD_LEASE_MS = 60 * 1000;

/** Lease that keeps a second request from taking the same hold's stock while the first is still taking it. */
function holdLease(now) {
    return new Date(now.getTime() + HOLD_LEASE_MS);
}

/**
 * Takes the stock a hold still needs, line by line. Each line takes qty minus what heldQty already
 * records, and heldQty is saved after every line, so a retry never takes a unit twice. Releases the
 * hold if a stop line is short. holdComplete is set last: a hold cut short by an error stays incomplete.
 */
async function holdStock(order, { now }) {
    const outcomes = [];
    for (let i = 0; i < order.items.length; i += 1) {
        const item = order.items[i];
        const already = Number(order.reservation?.heldQty?.[i]) || 0;
        const need = Math.max(0, item.qty - already);
        const outcome = need > 0 ? await takeStock({ ...item, qty: need }) : { taken: 0, policy: null };
        const total = already + outcome.taken;
        outcomes.push({ taken: total, policy: outcome.policy });
        if (outcome.taken > 0) {
            // Only record units on a hold that is still active. If a release ran meanwhile, it gave
            // back only the heldQty it saw, so these units belong to no hold: return them now.
            const recorded = await Order.updateOne(
                { _id: order._id, "reservation.stockHeld": true },
                { $set: { [`reservation.heldQty.${i}`]: total } }
            );
            if (recorded.modifiedCount !== 1) {
                await giveBackOrphanedUnits(order, i, outcome.taken);
                throw new StorefrontError("hold_in_progress", 503, "This checkout changed while it was being reserved — please try again in a moment");
            }
        }
    }

    const short = shortLines(order.items, outcomes);
    if (short.length > 0) {
        await releaseReservation(order._id, { storefrontId: order.storefront, reason: "out_of_stock", markDead: true, now });
        throw new StorefrontError("out_of_stock", 409, "Some items are out of stock", {
            lines: short.map(({ index, ...line }) => line),
        });
    }

    const backorderSet = {};
    order.items.forEach((item, i) => {
        backorderSet[`items.${i}.backorderedQty`] = item.qty - outcomes[i].taken;
    });
    await Order.updateOne(
        { _id: order._id, "reservation.stockHeld": true },
        { $set: { ...backorderSet, "reservation.holdComplete": true, "reservation.holdLeaseUntil": null } }
    );
}

/**
 * Returns units holdStock took after the hold was released. If the give-back fails, the units belong
 * to no order: log them and flag the order "stock_return_failed" for a manual stock fix. Never throws.
 */
async function giveBackOrphanedUnits(order, lineIndex, qty) {
    try {
        await giveBackStock(order.items[lineIndex], qty);
    } catch (err) {
        const line = order.items[lineIndex] || {};
        console.error(
            `[storefront/orders] ${qty} unit(s) of product ${String(line.product)} variant ${String(line.variantId)} ` +
            `(line ${lineIndex}, order ${order.number}) were taken after the hold was released and couldn't be returned; fix the stock by hand:`,
            err
        );
        await flagForReview(order, "stock_return_failed");
    }
}

/**
 * Finishes a hold that an error cut short: claims a lease, then takes the units still missing.
 * Returns the order as it is now. Throws 409 while another request holds the lease.
 */
async function finishIncompleteHold(order, now) {
    const captured = Boolean(order.externalPayment?.captureId);
    if (!holdNeedsResume(order.reservation) || order.status !== "pending_payment" || captured) return order;
    const claimed = await Order.findOneAndUpdate(
        {
            _id: order._id,
            status: "pending_payment",
            "externalPayment.captureId": UNCAPTURED,
            "reservation.stockHeld": true,
            "reservation.holdComplete": { $ne: true },
            $or: [{ "reservation.holdLeaseUntil": null }, { "reservation.holdLeaseUntil": { $lt: now } }],
        },
        { $set: { "reservation.holdLeaseUntil": holdLease(now) } },
        { returnDocument: "after" }
    ).lean();
    if (!claimed) {
        const fresh = await Order.findById(order._id).lean();
        if (fresh && !holdNeedsResume(fresh.reservation)) return fresh;
        throw new StorefrontError("hold_in_progress", 503, "This checkout is still being reserved — please try again in a moment");
    }
    await holdStock(claimed, { now });
    return Order.findById(order._id).lean();
}

/**
 * Reserve stock for a storefront checkout. Returns the reservation view; `reused` is true when the
 * idempotency key already produced an order.
 */
export async function reserveOrder(sf, body, { now = new Date() } = {}) {
    await dbConnect();
    await releaseExpiredReservations({ now, limit: EXPIRY_BATCH_LIMIT });

    const extras = normalizeReserveExtras(body);
    if (!extras.ok) throw new StorefrontError("invalid_input", 400, extras.error);
    const { idempotencyKey, customer } = extras.value;

    const existing = await findReuse(sf, idempotencyKey, customer.id);
    if (existing) return { order: reasonView(await finishIncompleteHold(existing, now)), reused: true };

    await assertHoldCapacity(sf, customer.id);
    const { settings, method } = await findActiveMethod(body);

    const input = normalizeCheckoutInput({ ...body, couponCode: "" }, { methodType: method.type });
    if (!input.ok) throw new StorefrontError("invalid_input", 400, input.error);
    const v = input.value;

    const ids = await sellableIds(sf);
    const quote = await loadQuote(
        {
            items: v.items,
            couponCode: "",
            shippingMethodId: v.shippingMethodId,
            taxState: v.address?.state || v.pickup?.state,
            giftWrap: v.giftWrap,
        },
        { now, allowedProductIds: ids }
    );
    const problem = quoteProblem(quote);
    if (problem) {
        const base = assetBase();
        throw new StorefrontError("quote_problem", 400, problem, {
            lines: quote.lines.map((line) => ({ ...line, image: absolutizeUrl(line.image, base) })),
        });
    }

    const hash = cartHash(v.items, {
        couponCode: "",
        shippingMethodId: v.shippingMethodId,
        giftWrap: v.giftWrap,
        address: v.address,
        pickup: v.pickup,
    });
    const number = await nextOrderNumber(`order:sf:${String(sf._id)}`, sf.orderNumberPrefix);
    const minutes = sf.reservationMinutes || DEFAULT_RESERVATION_MINUTES;

    let created;
    try {
        const doc = await Order.create({
            ...orderFields({
                userId: null,
                input: v,
                quote,
                method,
                giftWrapSelected: Boolean(v.giftWrap && settings.giftWrap.enabled),
                hash,
            }),
            number,
            user: null,
            source: "storefront",
            storefront: sf._id,
            storefrontCustomer: { id: customer.id, email: customer.email, name: customer.name },
            idempotencyKey,
            status: "pending_payment",
            reservation: {
                expiresAt: new Date(now.getTime() + minutes * MINUTE_MS),
                stockHeld: true,
                holdComplete: false,
                holdLeaseUntil: holdLease(now),
                heldQty: quote.lines.map(() => 0),
                releasedAt: null,
                releaseReason: "",
            },
            history: [{ status: "pending_payment", at: now, by: null, note: `Reserved by storefront ${sf.name}` }],
        });
        created = doc.toObject();
    } catch (err) {
        if (!isIdempotencyDuplicate(err)) throw err;
        const raced = await findReuse(sf, idempotencyKey, customer.id);
        if (raced) return { order: reasonView(await finishIncompleteHold(raced, now)), reused: true };
        throw err;
    }

    await holdStock(created, { now });
    const fresh = await Order.findById(created._id).lean();
    return { order: reasonView(fresh), reused: false };
}

async function extendHold(sf, orderId, order, now) {
    const extendedTo = new Date(Math.max(
        order.reservation.expiresAt ? new Date(order.reservation.expiresAt).getTime() : 0,
        now.getTime() + CAPTURE_GRACE_MS
    ));
    return Order.findOneAndUpdate(
        {
            _id: orderId,
            storefront: sf._id,
            status: "pending_payment",
            paymentFailedAt: null,
            "reservation.stockHeld": true,
            "externalPayment.captureId": UNCAPTURED,
        },
        { $set: { "reservation.expiresAt": extendedTo } },
        { returnDocument: "after" }
    ).lean();
}

async function retakeHold(sf, orderId, order, now) {
    return Order.findOneAndUpdate(
        {
            _id: orderId,
            storefront: sf._id,
            status: "pending_payment",
            paymentFailedAt: null,
            "reservation.stockHeld": false,
            "reservation.returnPending": { $ne: true },
            "externalPayment.captureId": UNCAPTURED,
        },
        {
            $set: {
                "reservation.stockHeld": true,
                "reservation.holdComplete": false,
                "reservation.holdLeaseUntil": holdLease(now),
                "reservation.heldQty": order.items.map(() => 0),
                "reservation.expiresAt": new Date(now.getTime() + CAPTURE_GRACE_MS),
                "reservation.releasedAt": null,
                "reservation.releaseReason": "",
            },
            $push: { history: { status: "pending_payment", at: now, by: null, note: "Hold re-taken before capture" } },
        },
        { returnDocument: "after" }
    ).lean();
}

/** Throws the 4xx error for a prepare-capture decision that refuses payment. */
function assertPayable(decision) {
    if (decision === "not_found") throw new StorefrontError("not_found", 404, "Order not found");
    if (decision === "order_cancelled") throw new StorefrontError("order_cancelled", 409, "This order was cancelled");
    if (decision === "bad_state") {
        throw new StorefrontError("bad_state", 409, "This checkout can't be paid any more — please start again");
    }
}

/**
 * Prepare a hold before PayPal capture: extend an active hold, or re-take a released one.
 * Returns the view and the action taken.
 */
export async function prepareCapture(sf, orderId, { now = new Date() } = {}) {
    await dbConnect();
    let returnStillPending = false;
    for (let pass = 0; pass < PREPARE_PASSES; pass += 1) {
        const order = await loadScoped(sf, orderId);
        const decision = prepareDecision(order);
        assertPayable(decision);
        if (decision === "already_captured") {
            return { order: reasonView(order), action: "already_captured" };
        }
        if (decision === "extend") {
            const ready = await finishIncompleteHold(order, now);
            const extended = await extendHold(sf, orderId, ready, now);
            if (extended) return { order: reasonView(extended), action: "extended" };
            continue;
        }
        // A released hold whose stock is still being given back can't be re-taken yet (retakeHold
        // needs returnPending != true). Finish the give-back (idempotent per line), then retry.
        returnStillPending = Boolean(order.reservation?.returnPending);
        if (returnStillPending) {
            await returnPendingStock(order);
            continue;
        }
        const retaken = await retakeHold(sf, orderId, order, now);
        if (retaken) {
            await holdStock(retaken, { now });
            const fresh = await loadScoped(sf, orderId);
            return { order: reasonView(fresh), action: "retaken" };
        }
    }
    if (returnStillPending) {
        // Still payable once the give-back finishes: tell xFlag to retry, don't kill the checkout.
        throw new StorefrontError("hold_in_progress", 503, "This checkout is still being updated — please try again in a moment");
    }
    throw new StorefrontError("bad_state", 409, "This checkout can't be paid any more — please start again");
}

/** Records the capture on a pending order (clears the hold expiry) before any claim. Null when the CAS lost. */
async function recordPayment(sf, orderId, payment, now) {
    return Order.findOneAndUpdate(
        {
            _id: orderId,
            storefront: sf._id,
            status: "pending_payment",
            "externalPayment.captureId": { $in: ["", null, payment.captureId] },
        },
        {
            $set: {
                externalPayment: {
                    provider: "paypal",
                    paypalOrderId: payment.paypalOrderId,
                    captureId: payment.captureId,
                    capturedAmount: payment.capturedAmount,
                    currency: payment.currency,
                    captureStatus: payment.captureStatus,
                    payerEmail: payment.payerEmail,
                    capturedAt: now,
                },
                "reservation.expiresAt": null,
            },
        },
        { returnDocument: "after" }
    ).lean();
}

const PAYMENT_PROBLEMS = {
    amount_mismatch: { httpStatus: 409, code: "amount_mismatch", message: "Captured amount doesn't match the order total" },
    payment_pending: { httpStatus: 202, code: "payment_pending", message: "Payment is pending at PayPal" },
};

/** A flagged payment answer: the order stays pending, the admin is alerted once. No captureId goes to the flag. */
async function flagProblem(recorded, reason, now, base) {
    const flagged = await flagPaymentProblem(recorded._id, { reason, userId: null, now });
    if (flagged) await sendAdminOrderEmail(flagged);
    const problem = PAYMENT_PROBLEMS[reason];
    return {
        httpStatus: problem.httpStatus,
        code: problem.code,
        message: problem.message,
        order: toCustomerOrderDetail(flagged || recorded, base),
        alreadyConfirmed: false,
    };
}

/**
 * Record and confirm a PayPal capture for a storefront order. Returns the answer the route maps
 * to 200, 202 or 409; throws StorefrontError for the 4xx cases that carry no order.
 */
export async function confirmPayment(sf, orderId, body, { now = new Date() } = {}) {
    const input = normalizeConfirmInput(body);
    if (!input.ok) throw new StorefrontError("invalid_input", 400, input.error);
    const payment = input.value;
    await dbConnect();
    const base = assetBase();

    for (let pass = 0; pass < CONFIRM_PASSES; pass += 1) {
        const order = await loadScoped(sf, orderId);
        const decision = confirmDecision(order, payment);
        if (decision === "not_found") throw new StorefrontError("not_found", 404, "Order not found");
        if (decision === "already_confirmed") {
            return { httpStatus: 200, order: toCustomerOrderDetail(order, base), alreadyConfirmed: true };
        }
        if (decision === "capture_conflict") {
            throw new StorefrontError("capture_conflict", 409, "Another payment is already recorded for this order");
        }
        if (decision === "order_cancelled") {
            throw new StorefrontError("order_cancelled", 409, "This order was cancelled — refund the buyer");
        }
        if (decision === "bad_state") throw new StorefrontError("bad_state", 409, "This order can't be paid");

        const recorded = await recordPayment(sf, orderId, payment, now);
        if (!recorded) continue;

        const check = paymentCheck(recorded, payment);
        if (check !== "ok") return flagProblem(recorded, check, now, base);

        const paid = await claimPaidOrder(recorded._id, {
            userId: null,
            note: `Paid via ${sf.name} storefront (PayPal capture ${payment.captureId})`,
            now,
        });
        if (!paid) continue;

        const final = await completeStorefrontPaidOrder(paid, sf, { now });
        return { httpStatus: 200, order: toCustomerOrderDetail(final, base), alreadyConfirmed: false };
    }
    throw new StorefrontError("bad_state", 409, "This order can't be paid");
}

async function flagForReview(order, reason) {
    try {
        const saved = await Order.findByIdAndUpdate(
            order._id,
            { $set: { "needsReview.flag": true }, $addToSet: { "needsReview.reasons": reason } },
            { returnDocument: "after" }
        ).lean();
        return saved || order;
    } catch (err) {
        console.error(`[storefront/orders] couldn't flag ${order.number} (${reason}) for review:`, err);
        return order;
    }
}

function flagFulfilmentError(order) {
    return flagForReview(order, "fulfilment_error");
}

/**
 * Takes stock again for a paid order whose hold was released. The compare-and-swap flips stockHeld
 * first, which stops any further give-backs; units a failed or unfinished give-back never returned
 * stay counted as held. Only the rest is taken. A null CAS means someone already re-took the stock.
 */
async function takeUnits(paid, quantities, startHeld) {
    const heldQty = paid.items.map((item, i) => Number(startHeld[i]) || 0);
    const outcomes = [];
    for (let i = 0; i < paid.items.length; i += 1) {
        const outcome = quantities[i] > 0
            ? await takeStock({ ...paid.items[i], qty: quantities[i] })
            : { taken: 0, policy: null };
        outcomes.push(outcome);
        heldQty[i] += outcome.taken;
        // Saved per line so units taken before a failure are never lost from the order's hold.
        await Order.updateOne({ _id: paid._id }, { $set: { "reservation.heldQty": [...heldQty] } });
    }
    return { heldQty, outcomes };
}

/** Writes back-ordered units per line, then records the outcome (oversold flags the order). */
async function settleTakenStock(paid, { heldQty, outcomes, quantities }) {
    const backordered = paid.items.map((item, i) => item.qty - heldQty[i]);
    const oversold = outcomes.some((o, i) => quantities[i] - o.taken > 0 && o.policy !== "backorder");
    const backorderSet = {};
    backordered.forEach((n, i) => {
        backorderSet[`items.${i}.backorderedQty`] = n;
    });
    await Order.updateOne(
        { _id: paid._id },
        { $set: { ...backorderSet, "reservation.returnPending": false } }
    );
    await recordStockOutcome(paid._id, { backordered, oversold });
}

async function retakeHeldStock(paid) {
    const flipped = await Order.findOneAndUpdate(
        { _id: paid._id, "reservation.stockHeld": false },
        { $set: { "reservation.stockHeld": true } },
        { returnDocument: "after" }
    ).lean();
    if (!flipped) return;

    const remaining = flipped.reservation?.heldQty || [];
    const quantities = unitsToRetake(paid.items, remaining);
    const taken = await takeUnits(paid, quantities, remaining);
    await settleTakenStock(paid, { ...taken, quantities });
}

/**
 * Backstop for a paid order whose hold is still in place. Takes the units no line holds and no line
 * back-ordered; a finished hold gives 0 on every line, so nothing is taken twice.
 */
async function finishPaidHold(paid) {
    const held = paid.reservation?.heldQty || [];
    const quantities = unitsToFinish(paid.items, held);
    if (quantities.every((n) => n === 0)) return;
    const taken = await takeUnits(paid, quantities, held);
    await settleTakenStock(paid, { ...taken, quantities });
}

/** Books stock for a paid order (re-take or backstop), then applies the credit-limit flag. Throws on DB failure. */
async function bookPaidOrder(paid, sf, { now }) {
    await Order.updateOne(
        { _id: paid._id, "settlement.status": { $in: ["none", null] } },
        {
            $set: {
                settlement: {
                    status: "unsettled",
                    amountOwed: amountOwed(paid.totals.total, sf.commissionPercent),
                    commissionPercent: sf.commissionPercent || 0,
                    batch: null,
                    reference: "",
                    settledAt: null,
                },
                paymentFailedAt: null,
            },
        }
    );

    if (paid.reservation?.stockHeld) {
        await finishPaidHold(paid);
    } else {
        await retakeHeldStock(paid);
    }

    if (sf.maxUnsettledAmount > 0) {
        const [sum] = await Order.aggregate([
            { $match: { storefront: sf._id, "settlement.status": "unsettled" } },
            { $group: { _id: null, total: { $sum: "$settlement.amountOwed" } } },
        ]);
        if (toCents(sum?.total || 0) > toCents(sf.maxUnsettledAmount)) {
            await Order.updateOne(
                { _id: paid._id },
                { $set: { "needsReview.flag": true }, $addToSet: { "needsReview.reasons": "storefront_credit_limit" } }
            );
        }
    }
    return Order.findById(paid._id).lean();
}

/**
 * Bookkeeping after a paid claim: settlement, stock re-take and the credit-limit flag, then the
 * admin email. Never throws; a failure flags the order "fulfilment_error" for a manual check.
 */
export async function completeStorefrontPaidOrder(paid, sf, { now = new Date() } = {}) {
    let final;
    try {
        final = (await bookPaidOrder(paid, sf, { now })) || paid;
    } catch (err) {
        console.error(`[storefront/orders] post-payment bookkeeping failed for ${paid.number}:`, err);
        final = await flagFulfilmentError(paid);
    }
    try {
        await sendAdminOrderEmail(final);
    } catch (err) {
        console.error(`[storefront/orders] admin email failed for ${paid.number}:`, err);
    }
    return final;
}

/**
 * Give back a hold: CAS on stockHeld, history entry, then stock returned per line from heldQty.
 * Returns true when this call released it.
 */
export async function releaseReservation(orderId, {
    storefrontId = null,
    reason,
    allowedStatuses = ["pending_payment"],
    requireNoCapture = true,
    expiredBefore = null,
    markDead = false,
    now = new Date(),
} = {}) {
    await dbConnect();
    const filter = { _id: orderId, status: { $in: allowedStatuses }, "reservation.stockHeld": true };
    if (storefrontId) filter.storefront = storefrontId;
    if (requireNoCapture) filter["externalPayment.captureId"] = UNCAPTURED;
    if (expiredBefore) filter["reservation.expiresAt"] = { $ne: null, $lt: expiredBefore };

    const set = {
        "reservation.stockHeld": false,
        "reservation.releasedAt": now,
        "reservation.releaseReason": reason,
        "reservation.returnPending": true,
    };
    if (markDead) set.paymentFailedAt = now;

    const doc = await Order.findOneAndUpdate(filter, { $set: set }, { returnDocument: "after" }).lean();
    if (!doc) return false;

    await Order.updateOne(
        { _id: doc._id },
        { $push: { history: { status: doc.status, at: now, by: null, note: `Reservation released (${reason})` } } }
    );
    await returnPendingStock(doc);
    return true;
}

/**
 * Puts a failed give-back's claim back and sets returnPending in the same write, so the next
 * retryPendingReturns sweep picks it up (and retakeHold, which needs returnPending != true, cannot
 * zero it first). If the restore matches nothing (a confirm re-took the order meanwhile, so stockHeld
 * is true again and the retake already took this line's full qty) or the restore fails, the claimed
 * units belong to no order: log the product, variant and qty, and flag the order "stock_return_failed"
 * so an admin can correct the stock by hand. Never throws.
 */
async function restoreFailedClaim(order, lineIndex, qty) {
    let modifiedCount = 0;
    try {
        const restore = await Order.updateOne(
            { _id: order._id, "reservation.stockHeld": false },
            { $set: { [`reservation.heldQty.${lineIndex}`]: qty, "reservation.returnPending": true } }
        );
        modifiedCount = restore.modifiedCount;
    } catch (restoreErr) {
        console.error(`[storefront/orders] couldn't restore the retry claim for ${order.number}:`, restoreErr);
    }
    if (!claimRestoreFailed(modifiedCount)) return;
    const line = order.items[lineIndex] || {};
    console.error(
        `[storefront/orders] ${qty} unit(s) of product ${String(line.product)} variant ${String(line.variantId)} ` +
        `(line ${lineIndex}, order ${order.number}) were taken from stock and never returned; fix the stock by hand`
    );
    await flagForReview(order, "stock_return_failed");
}

/**
 * Gives back each line's held units, one line at a time. A line is claimed by zeroing its heldQty
 * first, so a concurrent sweep cannot return it twice. A failed give-back restores the claim so a
 * later sweep retries it. returnPending clears only once every heldQty is zero.
 */
async function returnPendingStock(order) {
    const orderId = order._id;
    for (let i = 0; i < order.items.length; i += 1) {
        const qty = order.reservation?.heldQty?.[i] || 0;
        if (!(qty > 0)) continue;
        const heldPath = `reservation.heldQty.${i}`;
        const claim = await Order.updateOne(
            { _id: orderId, "reservation.stockHeld": false, [heldPath]: qty },
            { $set: { [heldPath]: 0 } }
        );
        if (claim.modifiedCount !== 1) continue;
        try {
            await giveBackStock(order.items[i], qty);
        } catch (err) {
            console.error(`[storefront/orders] couldn't return ${qty} unit(s) of line ${i} for ${order.number}; will retry:`, err);
            await restoreFailedClaim(order, i, qty);
        }
    }
    await Order.updateOne(
        { _id: orderId, "reservation.stockHeld": false, "reservation.heldQty": { $not: { $gt: 0 } } },
        { $set: { "reservation.returnPending": false } }
    );
}

/** Finishes give-backs that failed earlier (returnPending orders). Returns the count of orders processed. Never throws. */
async function retryPendingReturns({ limit = EXPIRY_BATCH_LIMIT } = {}) {
    try {
        const pending = await Order.find({
            source: "storefront",
            "reservation.stockHeld": false,
            "reservation.returnPending": true,
        })
            .limit(limit)
            .lean();
        for (const order of pending) {
            try {
                await returnPendingStock(order);
            } catch (err) {
                console.error(`[storefront/orders] retry of stock return failed for ${order.number}:`, err);
            }
        }
        return pending.length;
    } catch (err) {
        console.error("[storefront/orders] stock return retry scan failed:", err);
        return 0;
    }
}

/** Releases storefront holds whose expiry has passed, then retries failed stock give-backs. Returns the count released. Never throws. */
export async function releaseExpiredReservations({ now = new Date(), limit = EXPIRY_BATCH_LIMIT } = {}) {
    try {
        await dbConnect();
        const due = await Order.find({
            source: "storefront",
            status: "pending_payment",
            "reservation.stockHeld": true,
            "reservation.expiresAt": { $ne: null, $lt: now },
            "externalPayment.captureId": UNCAPTURED,
        })
            .select("_id")
            .limit(limit)
            .lean();

        let released = 0;
        for (const { _id } of due) {
            try {
                const done = await releaseReservation(_id, { reason: "expired", expiredBefore: now, now });
                if (done) released += 1;
            } catch (err) {
                console.error(`[storefront/orders] expiry release failed for ${String(_id)}:`, err);
            }
        }
        await retryPendingReturns({ limit });
        return released;
    } catch (err) {
        console.error("[storefront/orders] expiry scan failed:", err);
        return 0;
    }
}

/** Buyer- or storefront-initiated release. Returns { released, status }. */
export async function releaseForStorefront(sf, orderId, reason) {
    await dbConnect();
    const order = await loadScoped(sf, orderId);
    const decision = releaseDecision(order);
    if (decision === "not_found") throw new StorefrontError("not_found", 404, "Order not found");
    if (decision === "already_captured") throw new StorefrontError("already_captured", 409, "This order was already paid");
    if (decision === "noop") return { released: false, status: order.status };

    const released = await releaseReservation(orderId, { storefrontId: sf._id, reason });
    const fresh = await loadScoped(sf, orderId);
    return { released, status: fresh?.status ?? order.status };
}

/** The customer's orders in this storefront, newest first. */
export async function listCustomerOrders(sf, customerId) {
    await dbConnect();
    const orders = await Order.find(customerOrdersFilter(sf._id, customerId))
        .sort({ createdAt: -1 })
        .limit(CUSTOMER_ORDER_LIMIT)
        .lean();
    return orders.map((order) => toCustomerOrderSummary(order));
}

/** One of the customer's orders in this storefront, or null. */
export async function getCustomerOrder(sf, customerId, orderId) {
    if (!HEX24_RE.test(String(orderId))) return null;
    await dbConnect();
    const order = await Order.findOne({
        _id: orderId,
        storefront: sf._id,
        "storefrontCustomer.id": customerId,
    }).lean();
    return order ? toCustomerOrderDetail(order, assetBase()) : null;
}
