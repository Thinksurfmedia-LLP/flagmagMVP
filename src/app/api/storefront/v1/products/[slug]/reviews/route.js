import dbConnect from "@/lib/dbConnect";
import Review from "@/models/Review";
import { requireStorefront, sfOk, sfFail, sfFromError } from "@/lib/storefront/auth";
import { getStorefrontProduct } from "@/lib/storefront/catalog";
import { serialize } from "@/lib/store/catalog";
import { summarize } from "@/lib/store/reviewSummary";
import { parsePublicQuery, buildPublicFilter } from "@/lib/store/reviewQuery";

const PAGE_SIZE = 10;
const ITEM_FIELDS = "authorName rating recommend comfort fit topics title body verified reviewedAt";
const SUMMARY_FIELDS = "rating recommend comfort fit";

export async function GET(request, { params }) {
    const auth = await requireStorefront(request);
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const { slug } = await params;
        const page = await getStorefrontProduct(sf, slug);
        if (!page) return sfFail("Product not found", 404, "not_found");

        const sp = new URL(request.url).searchParams;
        const query = parsePublicQuery({
            star: sp.get("star"),
            topic: sp.get("topic"),
            sort: sp.get("sort"),
            page: sp.get("page"),
        });
        const productId = page.product._id;
        const filter = buildPublicFilter(productId, query);

        await dbConnect();
        const [all, items, total] = await Promise.all([
            Review.find({ product: productId, status: "approved" }).select(SUMMARY_FIELDS).lean(),
            Review.find(filter)
                .select(ITEM_FIELDS)
                .sort(query.sort)
                .skip((query.page - 1) * PAGE_SIZE)
                .limit(PAGE_SIZE)
                .lean(),
            Review.countDocuments(filter),
        ]);

        return sfOk({ summary: summarize(all), items: serialize(items) }, {
            meta: {
                total,
                page: query.page,
                pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
                pageSize: PAGE_SIZE,
            },
        });
    } catch (err) {
        return sfFromError("products/[slug]/reviews", err);
    }
}
