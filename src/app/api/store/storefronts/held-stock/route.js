import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { ok, fail, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";

const CONFLICT = "Could not load held stock";

/** Units currently held by pending storefront reservations for one product, per variant. */
function heldTotals(orders, productId) {
    const byVariant = {};
    let total = 0;
    for (const order of orders) {
        const heldQty = order.reservation?.heldQty || [];
        order.items.forEach((line, index) => {
            if (String(line.product) !== productId) return;
            const qty = Number(heldQty[index]) || 0;
            if (qty === 0) return;
            const variantKey = String(line.variantId);
            byVariant[variantKey] = (byVariant[variantKey] || 0) + qty;
            total += qty;
        });
    }
    return { total, byVariant };
}

// GET ?productId= units held for one product (site admin)
export async function GET(request) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const productId = (new URL(request.url).searchParams.get("productId") || "").toLowerCase();
        if (!HEX_ID_RE.test(productId)) return fail("productId must be a 24-character hex id", 400);

        await dbConnect();
        const orders = await Order.find({
            source: "storefront",
            status: "pending_payment",
            "reservation.stockHeld": true,
            "items.product": productId,
        })
            .select("items.product items.variantId reservation.heldQty")
            .lean();
        return ok(heldTotals(orders, productId));
    } catch (err) {
        return handleError("storefronts/held-stock", err, CONFLICT);
    }
}
