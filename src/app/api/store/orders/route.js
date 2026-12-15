import { after } from "next/server";
import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { buildOrderFilter } from "@/lib/store/orderQuery";
import { serialize } from "@/lib/store/catalog";
import { ok, fail, handleError } from "@/lib/store/apiResponse";
import { releaseExpiredReservations } from "@/lib/storefront/orders";

const PAGE_SIZE = 25;

/** source: "" -> no clause; "storefront" / "flagmag" -> that origin; unknown -> null. */
function sourceClause(source) {
    if (source === "storefront") return { source: "storefront" };
    if (source === "flagmag") return { source: { $ne: "storefront" } };
    return source === "" ? {} : null;
}

// GET admin order list: ?status=&source=&q=&page=
export async function GET(request) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;
        after(() => releaseExpiredReservations({ limit: 20 }).catch(() => {}));

        const sp = new URL(request.url).searchParams;
        const statusFilter = buildOrderFilter({ status: sp.get("status") || "", q: sp.get("q") || "" });
        if (!statusFilter) return fail("Unknown status", 400);
        const origin = sourceClause(sp.get("source") || "");
        if (!origin) return fail("Unknown source", 400);
        const filter = Object.keys(origin).length ? { $and: [statusFilter, origin] } : statusFilter;
        const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);

        await dbConnect();
        const [items, total] = await Promise.all([
            Order.find(filter)
                .select("number contact.name contact.email items.qty totals.total status needsReview createdAt source storefront storefrontCustomer settlement.status")
                .populate("storefront", "name")
                .sort({ createdAt: -1 })
                .skip((page - 1) * PAGE_SIZE)
                .limit(PAGE_SIZE)
                .lean(),
            Order.countDocuments(filter),
        ]);
        return ok(serialize(items), undefined, { meta: { total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) } });
    } catch (err) {
        return handleError("orders", err);
    }
}
