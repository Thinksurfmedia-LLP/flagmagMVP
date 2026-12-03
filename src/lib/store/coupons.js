// Server-only coupon lookups.
import dbConnect from "@/lib/dbConnect";
import Coupon from "@/models/Coupon";
import { normalizeCode } from "./couponRules.js";

/** Find a coupon by (case-insensitive) code. Returns the lean doc or null. */
export async function findCouponByCode(code) {
    const normalized = normalizeCode(code);
    if (!normalized) return null;
    await dbConnect();
    return Coupon.findOne({ code: normalized }).lean();
}
