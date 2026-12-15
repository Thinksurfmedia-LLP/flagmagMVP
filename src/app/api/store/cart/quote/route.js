import { after } from "next/server";
import { loadQuote } from "@/lib/store/quoteLoader";
import { ok, fail, readJson, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";
import { releaseExpiredReservations } from "@/lib/storefront/orders";

const MAX_LINES = 50;
const MAX_QTY = 99;

const isValidItem = (i) =>
    i && typeof i === "object" && HEX_ID_RE.test(i.productId) && HEX_ID_RE.test(i.variantId)
    && Number.isInteger(i.qty) && i.qty >= 1 && i.qty <= MAX_QTY;

// POST price a cart server-side (public)
export async function POST(request) {
    try {
        after(() => releaseExpiredReservations({ limit: 20 }).catch(() => {}));
        const body = await readJson(request);
        const items = body && body.items;
        if (!Array.isArray(items) || items.length < 1 || items.length > MAX_LINES || !items.every(isValidItem)) {
            return fail("Invalid cart", 400);
        }
        const str = (v) => (typeof v === "string" ? v : "");
        return ok(await loadQuote({
            items,
            couponCode: str(body.couponCode),
            shippingMethodId: str(body.shippingMethodId),
            taxState: str(body.taxState),
            giftWrap: body.giftWrap === true,
        }));
    } catch (err) {
        return handleError("cart/quote", err);
    }
}
