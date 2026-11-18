// Server-side cart quote (pure). The single place cart prices, coupon, shipping and tax are decided.

const { priceOrder } = require("./orderPricing.js");
const { checkCoupon, couponMessage, normalizeCode } = require("./couponRules.js");
const { lineAvailability } = require("./stockPolicy.js");
const { isUsState } = require("./usStates.js");

const GONE_ITEM = "This item is no longer available";
const GONE_OPTION = "This option is no longer available";
const PICK_METHOD = "Choose a shipping method";

function mergeItems(items) {
    const byVariant = new Map();
    for (const it of Array.isArray(items) ? items : []) {
        const key = String(it.variantId);
        const prev = byVariant.get(key);
        byVariant.set(key, prev ? { ...prev, qty: prev.qty + it.qty } : { productId: String(it.productId), variantId: key, qty: it.qty });
    }
    return [...byVariant.values()];
}

function buildLine(item, productsById) {
    const product = productsById.get(item.productId);
    const empty = {
        productId: item.productId, variantId: item.variantId, name: "", slug: "", image: "", subtitle: "",
        size: "", color: "", sku: "", unitPrice: 0, qty: item.qty, backorderQty: 0, error: "",
    };
    if (!product) return { ...empty, error: GONE_ITEM };
    // Display fields are filled even for unavailable items so the cart shows which one is affected.
    const variant = (product.variants || []).find((v) => String(v._id) === item.variantId);
    const display = {
        ...empty, name: product.name, slug: product.slug, image: (product.images && product.images[0]) || "",
        subtitle: product.subtitle || "",
        ...(variant ? { size: variant.size, color: variant.color, sku: variant.sku } : {}),
    };
    if (product.status !== "active") return { ...display, error: GONE_ITEM };
    const priced = { ...display, unitPrice: product.price };
    if (!variant) return { ...priced, error: GONE_OPTION };
    const avail = lineAvailability({ stock: variant.stock, policy: product.soldOutPolicy, qty: item.qty });
    return avail.ok ? { ...priced, backorderQty: avail.backorderQty } : { ...priced, error: avail.error };
}

function resolveCoupon(couponCode, coupon, subtotal, now) {
    const code = normalizeCode(couponCode);
    if (!code) return null;
    const check = checkCoupon(coupon, { subtotal, now });
    return {
        code,
        ok: check.ok,
        message: check.ok ? "" : couponMessage(check.reason, coupon),
        type: coupon ? coupon.type : null,
        value: coupon ? coupon.value : null,
    };
}

function buildQuote({ items, couponCode, products, coupon, settings, shippingMethodId, taxState, giftWrap, now }) {
    const productsById = new Map((products || []).map((p) => [String(p._id), p]));
    const lines = mergeItems(items).map((item) => buildLine(item, productsById));
    const valid = lines.filter((l) => !l.error);
    const pricedLines = valid.map((l) => ({ unitPrice: l.unitPrice, qty: l.qty }));
    const subtotal = priceOrder({ lines: pricedLines, coupon: null, shippingPrice: 0, giftWrapPrice: 0, taxRatePercent: 0 }).subtotal;

    const couponResult = resolveCoupon(couponCode, coupon, subtotal, now || new Date());

    let shippingMethod = null;
    let methodError;
    if (shippingMethodId) {
        shippingMethod = (settings.shippingMethods || []).find((m) => m.active && String(m._id) === String(shippingMethodId)) || null;
        if (!shippingMethod) methodError = PICK_METHOD;
    }

    const stateCode = String(taxState || "").trim().toUpperCase();
    const taxRatePercent = isUsState(stateCode) ? (settings.taxRates && settings.taxRates[stateCode]) || 0 : 0;
    const wrapOn = Boolean(giftWrap) && Boolean(settings.giftWrap && settings.giftWrap.enabled);
    const totals = priceOrder({
        lines: pricedLines,
        coupon: couponResult && couponResult.ok ? { type: couponResult.type, value: couponResult.value } : null,
        shippingPrice: shippingMethod ? shippingMethod.price : 0,
        giftWrapPrice: wrapOn ? settings.giftWrap.price : 0,
        taxRatePercent,
    });

    const quote = { lines, hasErrors: lines.some((l) => l.error), coupon: couponResult, shippingMethod, totals, taxRatePercent };
    return methodError ? { ...quote, methodError } : quote;
}

module.exports = { buildQuote };
