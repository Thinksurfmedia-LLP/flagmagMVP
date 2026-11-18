// Server-only: loads products, coupon and settings, then builds the quote.
import dbConnect from "@/lib/dbConnect";
import Product from "@/models/Product";
import { findCouponByCode } from "./coupons.js";
import { getStoreSettings } from "./settings.js";
import { buildQuote } from "./quote.js";

export async function loadQuote(body, { now = new Date() } = {}) {
    const ids = [...new Set(body.items.map((i) => String(i.productId)))];
    await dbConnect();
    const [products, coupon, settings] = await Promise.all([
        Product.find({ _id: { $in: ids } }).lean(),
        body.couponCode ? findCouponByCode(body.couponCode) : null,
        getStoreSettings(),
    ]);
    return buildQuote({
        items: body.items,
        couponCode: body.couponCode,
        products,
        coupon,
        settings,
        shippingMethodId: body.shippingMethodId,
        taxState: body.taxState,
        giftWrap: body.giftWrap,
        now,
    });
}
