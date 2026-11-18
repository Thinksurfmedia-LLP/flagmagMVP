// Server-only review helpers: product rating aggregate and purchase eligibility.
import mongoose from "mongoose";
import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import Product from "@/models/Product";
import Review from "@/models/Review";
import { HEX_ID_RE } from "./apiResponse.js";
import { summarize, ELIGIBLE_ORDER_STATUSES } from "./reviewSummary.js";

/** Recompute and store ratingAvg / ratingCount from the product's approved reviews. */
export async function recomputeProductRating(productId) {
    if (!HEX_ID_RE.test(String(productId))) return null;
    await dbConnect();
    const id = new mongoose.Types.ObjectId(String(productId));
    const ratings = await Review.find({ product: id, status: "approved" }).select("rating").lean();
    const { count, avg } = summarize(ratings);
    await Product.updateOne({ _id: id }, { $set: { ratingAvg: avg, ratingCount: count } });
    return { count, avg };
}

/** True when the user has an order containing the product in a paid-or-later status. */
export async function isUserEligible(userId, productId) {
    if (!HEX_ID_RE.test(String(userId)) || !HEX_ID_RE.test(String(productId))) return false;
    await dbConnect();
    const hit = await Order.exists({
        user: userId,
        "items.product": productId,
        status: { $in: ELIGIBLE_ORDER_STATUSES },
    });
    return Boolean(hit);
}
