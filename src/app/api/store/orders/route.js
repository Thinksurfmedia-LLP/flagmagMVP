import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { buildOrderFilter } from "@/lib/store/orderQuery";
import { serialize } from "@/lib/store/catalog";
import { ok, fail, handleError } from "@/lib/store/apiResponse";

const PAGE_SIZE = 25;

// GET admin order list: ?status=&q=&page=
export async function GET(request) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const sp = new URL(request.url).searchParams;
        const filter = buildOrderFilter({ status: sp.get("status") || "", q: sp.get("q") || "" });
        if (!filter) return fail("Unknown status", 400);
        const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);

        await dbConnect();
        const [items, total] = await Promise.all([
            Order.find(filter)
                .select("number contact.name contact.email items.qty totals.total status needsReview createdAt")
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
