import { requireStorefront, sfOk, sfFail, sfFromError, readJsonBody } from "@/lib/storefront/auth";
import { sellableIds } from "@/lib/storefront/catalog";
import { absolutizeUrl, assetBase } from "@/lib/storefront/shapes";
import { HEX_ID_RE } from "@/lib/store/apiResponse";
import { loadQuote } from "@/lib/store/quoteLoader";

const MAX_LINES = 50;
const MAX_QTY = 99;
const COUPONS_DISABLED_MESSAGE = "Coupons can't be used in this store.";

const isValidItem = (i) =>
    i && typeof i === "object" && HEX_ID_RE.test(i.productId) && HEX_ID_RE.test(i.variantId)
    && Number.isInteger(i.qty) && i.qty >= 1 && i.qty <= MAX_QTY;

const str = (v) => (typeof v === "string" ? v : "");

function couponResult(couponCode, quoteCoupon) {
    if (!couponCode) return quoteCoupon;
    return { code: couponCode, ok: false, message: COUPONS_DISABLED_MESSAGE, type: null, value: null };
}

export async function POST(request) {
    const auth = await requireStorefront(request);
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const body = await readJsonBody(request);
        const items = body && body.items;
        if (!Array.isArray(items) || items.length < 1 || items.length > MAX_LINES || !items.every(isValidItem)) {
            return sfFail("Invalid cart", 400, "invalid_input");
        }
        const ids = await sellableIds(sf);
        const quote = await loadQuote({
            items,
            couponCode: "",
            shippingMethodId: str(body.shippingMethodId),
            taxState: str(body.taxState),
            giftWrap: body.giftWrap === true,
        }, { allowedProductIds: ids });

        const base = assetBase();
        return sfOk({
            ...quote,
            lines: quote.lines.map((line) => ({ ...line, image: absolutizeUrl(line.image, base) })),
            coupon: couponResult(str(body.couponCode).trim(), quote.coupon),
        });
    } catch (err) {
        return sfFromError("quote", err);
    }
}
