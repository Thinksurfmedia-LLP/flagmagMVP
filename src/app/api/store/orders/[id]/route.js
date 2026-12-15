import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import Storefront from "@/models/Storefront";
import { requireAuth, requireSiteAdmin, hasRole } from "@/lib/apiAuth";
import { sendMail } from "@/lib/mailer";
import { canTransition, canAdminAct } from "@/lib/store/orderStatus";
import { claimPaidOrder, completePaidOrder } from "@/lib/store/orders";
import { statusEmail } from "@/lib/store/orderEmails";
import { serialize } from "@/lib/store/catalog";
import { ok, fail, readJson, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";
import { normalizeTrackingInput } from "@/lib/storefront/input";
import { completeStorefrontPaidOrder, releaseReservation } from "@/lib/storefront/orders";

const NOT_FOUND = "Order not found";
const EMAIL_STATUSES = ["shipped", "ready_for_pickup"];
const MAX_NOTE = 500;
const STALE = "Order was updated by someone else — reload";
const MARK_PAID_NOTE = "Marked paid by admin (verified in PayPal)";
const RESOLVED_NOTE = "Review resolved";
const TRACKING_NOTE = "Tracking updated";
const ACTION_REFUSED = {
    mark_paid: "Only a flagged order awaiting payment can be marked paid",
    resolve_review: "This order isn't flagged for review",
    confirm_storefront_payment: "Only a flagged storefront order with a recorded payment can be confirmed",
};

const withNote = (base, note) => (note ? `${base} — ${note}` : base);

// Re-read with storefront populated, so every PATCH answer matches GET (StorefrontCard reads order.storefront.name).
const reloadOrder = (id) => Order.findById(id).populate("storefront", "name").lean();

// GET one order: the buyer sees their own, a site admin sees any
export async function GET(request, { params }) {
    try {
        const auth = await requireAuth();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);
        await dbConnect();
        const order = await Order.findById(id).populate("storefront", "name").lean();
        if (!order) return fail(NOT_FOUND, 404);
        if (!hasRole(auth.user, "admin") && String(order.user) !== String(auth.user.id)) return fail("Forbidden", 403);
        return ok(serialize(order));
    } catch (err) {
        return handleError("orders/[id]", err);
    }
}

async function emailBuyer(order) {
    try {
        await sendMail({ to: order.contact.email, ...statusEmail(order) });
    } catch (err) {
        console.error(`[store/orders] status email for ${order.number} failed:`, err);
    }
}

/** Admin "mark paid": claim pending -> paid, then the same post-payment pipeline as a PayPal capture. */
async function markPaid(order, { adminId, note }) {
    const paid = await claimPaidOrder(order._id, { userId: adminId, note: withNote(MARK_PAID_NOTE, note) });
    if (!paid) return fail(STALE, 409);
    await completePaidOrder(paid);
    return ok(serialize(await reloadOrder(paid._id)));
}

async function resolveReview(order, { adminId, note }) {
    const updated = await Order.findOneAndUpdate(
        { _id: order._id, status: order.status, "needsReview.flag": true },
        {
            $set: { "needsReview.flag": false, "needsReview.reasons": [] },
            $push: { history: { status: order.status, at: new Date(), by: adminId, note: withNote(RESOLVED_NOTE, note) } },
        },
        { returnDocument: "after" }
    ).populate("storefront", "name").lean();
    return updated ? ok(serialize(updated)) : fail(STALE, 409);
}

/** Admin confirms a flagged storefront payment the buyer already captured on the storefront's PayPal. */
async function confirmStorefrontPayment(order, { adminId, note }) {
    const sf = await Storefront.findById(order.storefront).lean();
    if (!sf) return fail("Storefront not found", 409);
    const captureId = order.externalPayment.captureId;
    const paid = await claimPaidOrder(order._id, {
        userId: adminId,
        note: withNote(`Storefront payment confirmed by admin (capture ${captureId})`, note),
    });
    if (!paid) return fail(STALE, 409);
    await completeStorefrontPaidOrder(paid, sf);
    return ok(serialize(await reloadOrder(paid._id)));
}

const ACTIONS = {
    mark_paid: markPaid,
    resolve_review: resolveReview,
    confirm_storefront_payment: confirmStorefrontPayment,
};

/** Set the carrier tracking details shown to the buyer. */
async function updateTracking(order, { adminId, tracking }) {
    const parsed = normalizeTrackingInput(tracking);
    if (!parsed.ok) return fail(parsed.error, 400);
    const updated = await Order.findOneAndUpdate(
        { _id: order._id },
        {
            $set: { "fulfillment.tracking": parsed.value },
            $push: { history: { status: order.status, at: new Date(), by: adminId, note: TRACKING_NOTE } },
        },
        { returnDocument: "after" }
    ).populate("storefront", "name").lean();
    return updated ? ok(serialize(updated)) : fail(NOT_FOUND, 404);
}

const PROGRESSED_STATUSES = ["paid", "processing", "shipped", "ready_for_pickup", "completed"];

const isCancelledStorefrontOrder = (order) => order.source === "storefront" && order.status === "cancelled";

/**
 * True when the order was held at pending_payment and never paid, so its hold on stock is ours to
 * give back. A paid order keeps its stock (claimPaidOrder always writes a "paid" history entry).
 */
function wasNeverPaid(order) {
    if (order.status === "pending_payment") return true;
    if (order.status !== "cancelled") return false;
    return !(order.history || []).some((entry) => PROGRESSED_STATUSES.includes(entry.status));
}

async function flagFulfilmentError(orderId, err) {
    console.error(`[store/orders/[id]] cancelled-order settlement failed for ${String(orderId)}:`, err);
    try {
        await Order.updateOne(
            { _id: orderId },
            { $set: { "needsReview.flag": true }, $addToSet: { "needsReview.reasons": "fulfilment_error" } }
        );
    } catch (flagErr) {
        console.error(`[store/orders/[id]] couldn't flag ${String(orderId)} for review:`, flagErr);
    }
}

/**
 * A cancelled storefront order owes nothing, and a hold still on stock gives its units back.
 * Idempotent: safe to re-run on any later PATCH. A failure flags the order "fulfilment_error" and
 * is not rethrown, so the caller still gets the reloaded order. Returns the reloaded order.
 */
async function settleCancelledStorefrontOrder(order) {
    try {
        await Order.updateOne({ _id: order._id, "settlement.status": "unsettled" }, { $set: { "settlement.status": "void" } });
        if (order.reservation?.stockHeld && wasNeverPaid(order)) {
            await releaseReservation(order._id, { reason: "admin_cancelled", allowedStatuses: ["cancelled"], requireNoCapture: false });
        }
    } catch (err) {
        await flagFulfilmentError(order._id, err);
    }
    return reloadOrder(order._id);
}

async function moveStatus(order, { to, adminId, note }) {
    if (!canTransition(order, to)) return fail(`Can't move an order from ${order.status} to ${to}`, 409);
    const updated = await Order.findOneAndUpdate(
        { _id: order._id, status: order.status },
        { $set: { status: to }, $push: { history: { status: to, at: new Date(), by: adminId, note } } },
        { returnDocument: "after" }
    ).populate("storefront", "name").lean();
    if (!updated) return fail(STALE, 409);
    const isStorefront = order.source === "storefront";
    // Storefront orders: the storefront sends its own buyer emails, so FlagMag sends none.
    if (!isStorefront && EMAIL_STATUSES.includes(updated.status)) await emailBuyer(updated);
    if (isStorefront && to === "cancelled") {
        return ok(serialize(await settleCancelledStorefrontOrder(order)));
    }
    return ok(serialize(updated));
}

// PATCH (site admin): { status, note } moves an order to its next status;
// { action: "mark_paid" | "resolve_review" | "confirm_storefront_payment", note } handles a flagged order;
// { tracking: { carrier, number, url } } sets the shipping details.
export async function PATCH(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        const body = await readJson(request);
        if (body === null || typeof body !== "object") return fail("Invalid request body", 400);
        const isAction = typeof body.action === "string";
        const isStatus = typeof body.status === "string";
        const isTracking = !isAction && !isStatus && Object.hasOwn(body, "tracking");
        if (!isAction && !isStatus && !isTracking) return fail("Invalid request body", 400);
        if (isAction && !Object.hasOwn(ACTIONS, body.action)) return fail("Unknown action", 400);
        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);
        const note = typeof body.note === "string" ? body.note.trim().slice(0, MAX_NOTE) : "";

        await dbConnect();
        const order = await Order.findById(id).lean();
        if (!order) return fail(NOT_FOUND, 404);
        if (isCancelledStorefrontOrder(order)) {
            // Re-apply the settlement void and any stock release a failed earlier cancel left behind.
            const settled = await settleCancelledStorefrontOrder(order);
            if (!settled) return fail(NOT_FOUND, 404);
            if (isStatus && body.status === "cancelled") return ok(serialize(settled));
        }
        const ctx = { adminId: auth.user.id, note };
        if (isTracking) return await updateTracking(order, { adminId: auth.user.id, tracking: body.tracking });
        if (!isAction) return await moveStatus(order, { ...ctx, to: body.status });
        if (!canAdminAct(order, body.action)) return fail(ACTION_REFUSED[body.action], 409);
        return await ACTIONS[body.action](order, ctx);
    } catch (err) {
        return handleError("orders/[id]", err);
    }
}
