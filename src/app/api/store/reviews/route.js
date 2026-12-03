import dbConnect from "@/lib/dbConnect";
import Product from "@/models/Product";
import Review from "@/models/Review";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { serialize } from "@/lib/store/catalog";
import { ok, fail, created, readJson, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";
import { normalizeReviewInput } from "@/lib/store/reviewInput";
import { buildAdminFilter, toPage } from "@/lib/store/reviewQuery";
import { recomputeProductRating } from "@/lib/store/reviews";

const PAGE_SIZE = 25;

// GET admin review list: ?status=pending|approved|hidden&product=&page=
export async function GET(request) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const sp = new URL(request.url).searchParams;
        const built = buildAdminFilter({ status: sp.get("status") || "", product: sp.get("product") || "" });
        if (!built.ok) return fail(built.error, 400);
        const page = toPage(sp.get("page"));

        await dbConnect();
        const [items, total] = await Promise.all([
            Review.find(built.filter)
                .populate("product", "name slug")
                .sort({ reviewedAt: -1, _id: -1 })
                .skip((page - 1) * PAGE_SIZE)
                .limit(PAGE_SIZE)
                .lean(),
            Review.countDocuments(built.filter),
        ]);
        return ok(serialize(items), undefined, { meta: { total, page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) } });
    } catch (err) {
        return handleError("reviews", err);
    }
}

// POST admin-authored review; goes live immediately
export async function POST(request) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const body = await readJson(request);
        if (body === null || typeof body !== "object") return fail("Invalid request body", 400);
        const productId = body.productId;
        if (typeof productId !== "string" || !HEX_ID_RE.test(productId)) return fail("Product is required", 400);
        const input = normalizeReviewInput(body, { source: "admin" });
        if (!input.ok) return fail(input.error, 400);

        await dbConnect();
        const product = await Product.findById(productId).select("_id").lean();
        if (!product) return fail("Product not found", 404);

        const review = await Review.create({
            ...input.value,
            product: product._id,
            user: null,
            source: "admin",
            status: "approved",
            verified: false,
        });
        await recomputeProductRating(product._id);
        return created(serialize(review));
    } catch (err) {
        return handleError("reviews", err);
    }
}
