import dbConnect from "@/lib/dbConnect";
import Coupon from "@/models/Coupon";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { normalizeCouponInput } from "@/lib/store/couponRules";
import { serialize } from "@/lib/store/catalog";
import { ok, fail, readJson, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";

const DUPLICATE = "A coupon with this code already exists";
const NOT_FOUND = "Coupon not found";

// GET one coupon (site admin)
export async function GET(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);
        await dbConnect();
        const coupon = await Coupon.findById(id).lean();
        if (!coupon) return fail(NOT_FOUND, 404);
        return ok(serialize(coupon));
    } catch (err) {
        return handleError("coupons/[id]", err, DUPLICATE);
    }
}

// PUT update coupon (site admin); usedCount is never editable
export async function PUT(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        const body = await readJson(request);
        if (body === null) return fail("Invalid request body", 400);
        const input = normalizeCouponInput(body);
        if (!input.ok) return fail(input.error, 400);

        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);
        await dbConnect();
        const updated = await Coupon.findByIdAndUpdate(id, input.value, { returnDocument: "after", runValidators: true });
        if (!updated) return fail(NOT_FOUND, 404);
        return ok(serialize(updated));
    } catch (err) {
        return handleError("coupons/[id]", err, DUPLICATE);
    }
}

// DELETE deactivates the coupon (kept so past orders still reference it)
export async function DELETE(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);
        await dbConnect();
        const updated = await Coupon.findByIdAndUpdate(id, { active: false }, { returnDocument: "after" });
        if (!updated) return fail(NOT_FOUND, 404);
        return ok(serialize(updated));
    } catch (err) {
        return handleError("coupons/[id]", err, DUPLICATE);
    }
}
