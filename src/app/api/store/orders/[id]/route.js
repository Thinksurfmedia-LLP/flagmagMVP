import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import { requireAuth, requireSiteAdmin, hasRole } from "@/lib/apiAuth";
import { sendMail } from "@/lib/mailer";
import { canTransition } from "@/lib/store/orderStatus";
import { statusEmail } from "@/lib/store/orderEmails";
import { serialize } from "@/lib/store/catalog";
import { ok, fail, readJson, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";

const NOT_FOUND = "Order not found";
const EMAIL_STATUSES = ["shipped", "ready_for_pickup"];
const MAX_NOTE = 500;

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

// PATCH move an order to its next status (site admin)
export async function PATCH(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        const body = await readJson(request);
        if (body === null || typeof body.status !== "string") return fail("Invalid request body", 400);
        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);
        const note = typeof body.note === "string" ? body.note.trim().slice(0, MAX_NOTE) : "";

        await dbConnect();
        const order = await Order.findById(id).lean();
        if (!order) return fail(NOT_FOUND, 404);
        if (!canTransition(order, body.status)) {
            return fail(`Can't move an order from ${order.status} to ${body.status}`, 409);
        }

        const now = new Date();
        const updated = await Order.findOneAndUpdate(
            { _id: id, status: order.status },
            {
                $set: { status: body.status },
                $push: { history: { status: body.status, at: now, by: auth.user.id, note } },
            },
            { returnDocument: "after" }
        ).lean();
        if (!updated) return fail("Order was updated by someone else — reload", 409);

        if (EMAIL_STATUSES.includes(updated.status)) await emailBuyer(updated);
        return ok(serialize(updated));
    } catch (err) {
        return handleError("orders/[id]", err);
    }
}
