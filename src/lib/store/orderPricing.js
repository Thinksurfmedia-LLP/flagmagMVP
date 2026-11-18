const crypto = require("crypto");
const { toCents, fromCents } = require("./money.js");

// Half-up percentage of a cents amount, tolerant of float noise.
function percentOfCents(cents, percent) {
    return Math.round(Number((cents * percent / 100).toPrecision(15)));
}

function priceOrder({ lines, coupon, shippingPrice, giftWrapPrice, taxRatePercent }) {
    const subtotalCents = (lines || []).reduce(
        (sum, l) => sum + toCents(l.unitPrice) * Math.max(0, Math.floor(Number(l.qty) || 0)),
        0
    );

    let discountCents = 0;
    if (coupon && coupon.type === "percent") {
        discountCents = percentOfCents(subtotalCents, Number(coupon.value) || 0);
    } else if (coupon && coupon.type === "fixed") {
        discountCents = toCents(coupon.value);
    }
    discountCents = Math.min(Math.max(discountCents, 0), subtotalCents);

    const giftWrapCents = Math.max(0, toCents(giftWrapPrice));
    const shippingCents = Math.max(0, toCents(shippingPrice));
    const taxBaseCents = subtotalCents - discountCents + giftWrapCents;
    const taxCents = percentOfCents(taxBaseCents, Number(taxRatePercent) || 0);
    const totalCents = taxBaseCents + shippingCents + taxCents;

    return {
        subtotal: fromCents(subtotalCents),
        discount: fromCents(discountCents),
        giftWrap: fromCents(giftWrapCents),
        shipping: fromCents(shippingCents),
        taxBase: fromCents(taxBaseCents),
        tax: fromCents(taxCents),
        total: fromCents(totalCents),
    };
}

function cartHash(items, extras) {
    const sorted = [...(items || [])]
        .map((i) => ({ productId: String(i.productId), variantId: String(i.variantId ?? ""), qty: Number(i.qty) }))
        .sort((a, b) =>
            a.productId.localeCompare(b.productId) ||
            a.variantId.localeCompare(b.variantId) ||
            a.qty - b.qty
        );
    return crypto
        .createHash("sha1")
        .update(JSON.stringify(sorted) + JSON.stringify(extras || {}))
        .digest("hex");
}

module.exports = { priceOrder, cartHash };
