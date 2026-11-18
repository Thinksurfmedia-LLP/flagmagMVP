import dbConnect from "@/lib/dbConnect";
import Coupon from "@/models/Coupon";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { normalizeCouponInput } from "@/lib/store/couponRules";
import { serialize } from "@/lib/store/catalog";
import { ok, created, fail, readJson, handleError } from "@/lib/store/apiResponse";

const DUPLICATE = "A coupon with this code already exists";

// GET all coupons, newest first (site admin)
export async function GET() {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        await dbConnect();
        const coupons = await Coupon.find().sort({ createdAt: -1 }).lean();
        return ok(serialize(coupons));
    } catch (err) {
        return handleError("coupons", err, DUPLICATE);
    }
}

// POST create coupon (site admin)
export async function POST(request) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const body = await readJson(request);
        if (body === null) return fail("Invalid request body", 400);
        const input = normalizeCouponInput(body);
        if (!input.ok) return fail(input.error, 400);

        await dbConnect();
        const coupon = await Coupon.create(input.value);
        return created(serialize(coupon));
    } catch (err) {
        return handleError("coupons", err, DUPLICATE);
    }
}
