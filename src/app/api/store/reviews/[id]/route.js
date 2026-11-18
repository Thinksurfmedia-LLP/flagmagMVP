import dbConnect from "@/lib/dbConnect";
import Review from "@/models/Review";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { serialize } from "@/lib/store/catalog";
import { ok, fail, readJson, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";
import { normalizeReviewInput } from "@/lib/store/reviewInput";
import { STATUSES } from "@/lib/store/reviewQuery";
import { recomputeProductRating } from "@/lib/store/reviews";

const NOT_FOUND = "Review not found";
const EDITABLE = ["rating", "recommend", "comfort", "fit", "topics", "title", "body", "authorName", "reviewedAt"];

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));

// PATCH moderate (status) and/or edit an admin-authored review
export async function PATCH(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);
        const body = await readJson(request);
        if (body === null || typeof body !== "object" || Array.isArray(body)) return fail("Invalid request body", 400);

        const edits = pick(body, EDITABLE);
        const hasStatus = body.status !== undefined;
        if (!hasStatus && Object.keys(edits).length === 0) return fail("Nothing to update", 400);
        if (hasStatus && !STATUSES.includes(body.status)) return fail("Unknown status", 400);

        await dbConnect();
        const review = await Review.findById(id);
        if (!review) return fail(NOT_FOUND, 404);

        const update = {};
        if (hasStatus) update.status = body.status;
        if (Object.keys(edits).length > 0) {
            if (review.source !== "admin") return fail("Buyer reviews can only be approved, hidden or deleted", 409);
            const current = review.toObject();
            const input = normalizeReviewInput({ ...pick(current, EDITABLE), ...edits }, { source: "admin" });
            if (!input.ok) return fail(input.error, 400);
            Object.assign(update, input.value);
        }

        review.set(update);
        await review.save();
        await recomputeProductRating(review.product);
        return ok(serialize(review));
    } catch (err) {
        return handleError("reviews/[id]", err);
    }
}

// DELETE removes the review for good
export async function DELETE(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);
        await dbConnect();
        const review = await Review.findByIdAndDelete(id);
        if (!review) return fail(NOT_FOUND, 404);
        await recomputeProductRating(review.product);
        return ok({ deleted: true });
    } catch (err) {
        return handleError("reviews/[id]", err);
    }
}
