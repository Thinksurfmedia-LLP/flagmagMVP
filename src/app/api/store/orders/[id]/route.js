import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import { requireAuth, requireSiteAdmin, hasRole } from "@/lib/apiAuth";
import { sendMail } from "@/lib/mailer";
import { canTransition, canAdminAct } from "@/lib/store/orderStatus";
import { claimPaidOrder, completePaidOrder } from "@/lib/store/orders";
import { statusEmail } from "@/lib/store/orderEmails";
import { serialize } from "@/lib/store/catalog";
import { ok, fail, readJson, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";

const NOT_FOUND = "Order not found";
const EMAIL_STATUSES = ["shipped", "ready_for_pickup"];
const MAX_NOTE = 500;
const STALE = "Order was updated by someone else — reload";
const MARK_PAID_NOTE = "Marked paid by admin (verified in PayPal)";
const RESOLVED_NOTE = "Review resolved";
const ACTION_REFUSED = {
    mark_paid: "Only a flagged order awaiting payment can be marked paid",
    resolve_review: "This order isn't flagged for review",
};

const withNote = (base, note) => (note ? `${base} — ${note}` : base);

// GET one order: the buyer sees their own, a site admin sees any
export async function GET(request, { params }) {
    try {
        const auth = await requireAuth();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);
        await dbConnect();
        const order = await Order.findById(id).lean();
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
    return ok(serialize(await completePaidOrder(paid)));
}

async function resolveReview(order, { adminId, note }) {
    const updated = await Order.findOneAndUpdate(
        { _id: order._id, status: order.status, "needsReview.flag": true },
        {
            $set: { "needsReview.flag": false, "needsReview.reasons": [] },
            $push: { history: { status: order.status, at: new Date(), by: adminId, note: withNote(RESOLVED_NOTE, note) } },
        },
        { returnDocument: "after" }
    ).lean();
    return updated ? ok(serialize(updated)) : fail(STALE, 409);
}

const ACTIONS = { mark_paid: markPaid, resolve_review: resolveReview };

async function moveStatus(order, { to, adminId, note }) {
    if (!canTransition(order, to)) return fail(`Can't move an order from ${order.status} to ${to}`, 409);
    const updated = await Order.findOneAndUpdate(
        { _id: order._id, status: order.status },
        { $set: { status: to }, $push: { history: { status: to, at: new Date(), by: adminId, note } } },
        { returnDocument: "after" }
    ).lean();
    if (!updated) return fail(STALE, 409);
    if (EMAIL_STATUSES.includes(updated.status)) await emailBuyer(updated);
    return ok(serialize(updated));
}

// PATCH (site admin): { status, note } moves an order to its next status;
// { action: "mark_paid" | "resolve_review", note } handles a flagged order.
export async function PATCH(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        const body = await readJson(request);
        const isAction = typeof body?.action === "string";
        if (body === null || (!isAction && typeof body.status !== "string")) return fail("Invalid request body", 400);
        if (isAction && !Object.hasOwn(ACTIONS, body.action)) return fail("Unknown action", 400);
        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);
        const note = typeof body.note === "string" ? body.note.trim().slice(0, MAX_NOTE) : "";

        await dbConnect();
        const order = await Order.findById(id).lean();
        if (!order) return fail(NOT_FOUND, 404);
        const ctx = { adminId: auth.user.id, note };
        if (!isAction) return await moveStatus(order, { ...ctx, to: body.status });
        if (!canAdminAct(order, body.action)) return fail(ACTION_REFUSED[body.action], 409);
        return await ACTIONS[body.action](order, ctx);
    } catch (err) {
        return handleError("orders/[id]", err);
    }
}
