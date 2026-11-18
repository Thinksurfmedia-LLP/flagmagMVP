import dbConnect from "@/lib/dbConnect";
import Product from "@/models/Product";
import Review from "@/models/Review";
import User from "@/models/User";
import { getAuthState } from "@/lib/auth";
import { requireAuth } from "@/lib/apiAuth";
import { serialize } from "@/lib/store/catalog";
import { ok, fail, created, readJson, handleError } from "@/lib/store/apiResponse";
import { normalizeReviewInput } from "@/lib/store/reviewInput";
import { summarize } from "@/lib/store/reviewSummary";
import { parsePublicQuery, buildPublicFilter } from "@/lib/store/reviewQuery";
import { isUserEligible } from "@/lib/store/reviews";
import { createRateLimiter } from "@/lib/store/rateLimit";

const PAGE_SIZE = 10;
const MAX_NAME = 80;
const FALLBACK_NAME = "Customer";
const NOT_FOUND = "Product not found";
const DUPLICATE = "You've already reviewed this product";
const ITEM_FIELDS = "authorName rating recommend comfort fit topics title body verified reviewedAt";
const SUMMARY_FIELDS = "rating recommend comfort fit";

const limiter = createRateLimiter({ limit: 5, windowMs: 60 * 60 * 1000 });

const findActiveProduct = (slug) => Product.findOne({ slug, status: "active" }).select("_id").lean();

// GET public approved reviews: ?star=&topic=&sort=newest|highest|lowest&page=
export async function GET(request, { params }) {
    try {
        const { id: slug } = await params;
        const sp = new URL(request.url).searchParams;
        const query = parsePublicQuery({
            star: sp.get("star"),
            topic: sp.get("topic"),
            sort: sp.get("sort"),
            page: sp.get("page"),
        });

        await dbConnect();
        const product = await findActiveProduct(slug);
        if (!product) return fail(NOT_FOUND, 404);

        const { user } = await getAuthState();
        const filter = buildPublicFilter(product._id, query);

        const [all, items, total] = await Promise.all([
            Review.find({ product: product._id, status: "approved" }).select(SUMMARY_FIELDS).lean(),
            Review.find(filter)
                .select(ITEM_FIELDS)
                .sort(query.sort)
                .skip((query.page - 1) * PAGE_SIZE)
                .limit(PAGE_SIZE)
                .lean(),
            Review.countDocuments(filter),
        ]);

        const viewer = { loggedIn: Boolean(user), eligible: false, alreadyReviewed: false, isAdmin: false, displayName: "" };
        if (user) {
            const [eligible, existing, name] = await Promise.all([
                isUserEligible(user.id, product._id),
                Review.exists({ product: product._id, user: user.id }),
                authorNameFor(user),
            ]);
            viewer.eligible = eligible;
            viewer.alreadyReviewed = Boolean(existing);
            viewer.isAdmin = isSiteAdmin(user);
            viewer.displayName = name.slice(0, MAX_NAME) || FALLBACK_NAME;
        }

        return ok({ summary: summarize(all), items: serialize(items), viewer }, undefined, {
            meta: { total, page: query.page, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) },
        });
    } catch (err) {
        return handleError("products/[id]/reviews", err);
    }
}

// Same role check as requireSiteAdmin (src/lib/apiAuth.js).
const isSiteAdmin = (user) => (user.roles?.length ? user.roles : [user.role]).includes("admin");

async function authorNameFor(user) {
    if (typeof user.name === "string" && user.name.trim()) return user.name.trim();
    const doc = await User.findById(user.id).select("name").lean();
    return doc?.name?.trim() || "";
}

// POST a buyer review (login + verified purchase); starts pending
export async function POST(request, { params }) {
    try {
        const auth = await requireAuth();
        if (!auth.authorized) return auth.response;
        const { user } = auth;

        if (!limiter.hit(String(user.id))) return fail("Too many reviews, please try again later", 429);

        const body = await readJson(request);
        if (body === null) return fail("Invalid request body", 400);
        const input = normalizeReviewInput(body, { source: "buyer" });
        if (!input.ok) return fail(input.error, 400);

        const { id: slug } = await params;
        await dbConnect();
        const product = await findActiveProduct(slug);
        if (!product) return fail(NOT_FOUND, 404);

        if (!(await isUserEligible(user.id, product._id))) {
            return fail("Only customers who bought this item can review it.", 403);
        }

        const authorName = (await authorNameFor(user)).slice(0, MAX_NAME) || FALLBACK_NAME;
        await Review.create({
            ...input.value,
            product: product._id,
            user: user.id,
            source: "buyer",
            authorName,
            status: "pending",
            verified: true,
        });
        return created({ status: "pending" });
    } catch (err) {
        return handleError("products/[id]/reviews", err, DUPLICATE);
    }
}
