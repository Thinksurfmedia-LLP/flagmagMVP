// Maps FlagMag documents onto the public storefront API shapes (PLAN §3.1).
// Private fields (history, cartHash, user, idempotencyKey, settlement, paypal,
// storefrontCustomer) are never copied into a response.

const { itemCount, myOrderStatusLabel } = require("../store/myOrders.js");
const { toIso } = require("./ledger.js");

const COUNTRY_NAME = "United States";

const text = (value) => (value === undefined || value === null ? "" : String(value));
const idText = (value) => (value === undefined || value === null ? "" : String(value));
const numberOr = (value, fallback) => (value === undefined || value === null ? fallback : Number(value) || 0);
const numberOrNull = (value) => (value === undefined || value === null || value === "" ? null : Number(value));

/** Makes a site-relative URL absolute against the public FlagMag origin. */
function absolutizeUrl(url, base) {
    if (base && typeof url === "string" && url.startsWith("/") && !url.startsWith("//")) {
        return base.replace(/\/+$/, "") + url;
    }
    return url;
}

function assetBase(env = process.env) {
    return String(env.STOREFRONT_ASSET_BASE_URL || env.STORE_SITE_URL || "").trim();
}

function toStoreVariant(variant) {
    return {
        _id: idText(variant._id),
        sku: text(variant.sku),
        size: text(variant.size),
        color: text(variant.color),
        colorHex: text(variant.colorHex),
        stock: Number(variant.stock) || 0,
    };
}

function toCategoryRef(category) {
    if (!category || typeof category !== "object" || typeof category.name !== "string") {
        return null;
    }
    return { _id: idText(category._id), name: category.name, slug: text(category.slug) };
}

/** StoreProduct. `selectionEntry` supplies featured/sortOrder from the storefront selection. */
function toStoreProduct(product, selectionEntry, base) {
    const entry = selectionEntry || {};
    return {
        _id: idText(product._id),
        slug: text(product.slug),
        name: text(product.name),
        subtitle: text(product.subtitle),
        shortDescription: text(product.shortDescription),
        description: text(product.description),
        highlight: text(product.highlight),
        details: text(product.details),
        specsCare: text(product.specsCare),
        price: Number(product.price) || 0,
        compareAtPrice: numberOrNull(product.compareAtPrice),
        images: (product.images || []).map((img) => absolutizeUrl(text(img), base)),
        colorImages: (product.colorImages || []).map((entryImage) => ({
            color: text(entryImage.color),
            image: absolutizeUrl(text(entryImage.image), base),
        })),
        variants: (product.variants || []).map(toStoreVariant),
        soldOutPolicy: product.soldOutPolicy || "stop",
        newBadge: product.newBadge || "auto",
        tags: (product.tags || []).map(text),
        createdAt: toIso(product.createdAt) || "",
        ratingAvg: Number(product.ratingAvg) || 0,
        ratingCount: Number(product.ratingCount) || 0,
        category: toCategoryRef(product.category),
        featured: entry.featured === true,
        sortOrder: Number(entry.sortOrder) || 0,
    };
}

/** StoreCategory. */
function toCategoryView(cat, base) {
    return {
        _id: idText(cat._id),
        name: text(cat.name),
        slug: text(cat.slug),
        image: absolutizeUrl(text(cat.image), base),
        sortOrder: numberOr(cat.sortOrder, 0),
        activeCount: numberOr(cat.activeCount, 0),
        minPrice: numberOrNull(cat.minPrice),
        bestDiscountPercent: numberOrNull(cat.bestDiscountPercent),
        coverImage: cat.coverImage ? absolutizeUrl(text(cat.coverImage), base) : null,
        ratingAvg: numberOr(cat.ratingAvg, 0),
    };
}

/** OrderItemView. */
function toOrderItemView(line, base) {
    return {
        productId: idText(line.product),
        variantId: idText(line.variantId),
        name: text(line.name),
        slug: text(line.slug),
        image: absolutizeUrl(text(line.image), base),
        sku: text(line.sku),
        size: text(line.size),
        color: text(line.color),
        unitPrice: numberOr(line.unitPrice, 0),
        qty: numberOr(line.qty, 0),
        backorderedQty: numberOr(line.backorderedQty, 0),
    };
}

function toOrderTotals(totals = {}) {
    return {
        subtotal: numberOr(totals.subtotal, 0),
        discount: numberOr(totals.discount, 0),
        giftWrap: numberOr(totals.giftWrap, 0),
        shipping: numberOr(totals.shipping, 0),
        taxRate: numberOr(totals.taxRate, 0),
        tax: numberOr(totals.tax, 0),
        total: numberOr(totals.total, 0),
    };
}

/** A hold is active while the order still owns stock, awaits payment and has not been declined. */
function isReservationActive(order) {
    return Boolean(order.reservation?.stockHeld) && order.status === "pending_payment" && !order.paymentFailedAt;
}

/** ReservationView returned by reserve and prepare-capture. */
function toReservationView(order, base) {
    return {
        id: idText(order._id),
        number: text(order.number),
        status: text(order.status),
        totals: toOrderTotals(order.totals),
        items: (order.items || []).map((line) => toOrderItemView(line, base)),
        reservation: {
            expiresAt: toIso(order.reservation?.expiresAt),
            active: isReservationActive(order),
            releaseReason: text(order.reservation?.releaseReason),
        },
    };
}

/** CustomerOrderSummary. */
function toCustomerOrderSummary(order) {
    return {
        id: idText(order._id),
        number: text(order.number),
        createdAt: toIso(order.createdAt) || "",
        paidAt: toIso(order.paidAt),
        status: text(order.status),
        statusLabel: myOrderStatusLabel(order),
        itemCount: itemCount(order),
        total: numberOr(order.totals?.total, 0),
    };
}

function toFulfillment(fulfillment = {}, base) {
    const address = fulfillment.address
        ? {
            fullAddress: text(fulfillment.address.fullAddress),
            houseNo: text(fulfillment.address.houseNo),
            street: text(fulfillment.address.street),
            city: text(fulfillment.address.city),
            state: text(fulfillment.address.state),
            zip: text(fulfillment.address.zip),
            country: COUNTRY_NAME,
        }
        : null;
    const pickup = fulfillment.pickup ? { state: text(fulfillment.pickup.state), city: text(fulfillment.pickup.city) } : null;
    const tracking = fulfillment.tracking || {};
    const hasTracking = [tracking.carrier, tracking.number, tracking.url].some((v) => text(v) !== "");
    return {
        type: fulfillment.type === "pickup" ? "pickup" : "ship",
        methodName: text(fulfillment.methodName),
        price: numberOr(fulfillment.price, 0),
        address,
        pickup,
        tracking: hasTracking
            ? { carrier: text(tracking.carrier), number: text(tracking.number), url: text(tracking.url) }
            : null,
    };
}

/** CustomerOrderDetail. Strips every private field listed in the module header. */
function toCustomerOrderDetail(order, base) {
    const contact = order.contact || {};
    const giftWrap = order.giftWrap || {};
    const external = order.externalPayment || {};
    return {
        ...toCustomerOrderSummary(order),
        needsReview: Boolean(order.needsReview && order.needsReview.flag),
        items: (order.items || []).map((line) => toOrderItemView(line, base)),
        fulfillment: toFulfillment(order.fulfillment, base),
        contact: { name: text(contact.name), phone: text(contact.phone), email: text(contact.email) },
        giftWrap: { selected: Boolean(giftWrap.selected), price: numberOr(giftWrap.price, 0) },
        totals: toOrderTotals(order.totals),
        payment: {
            paypalOrderId: text(external.paypalOrderId),
            captureId: text(external.captureId),
            capturedAmount: numberOr(external.capturedAmount, 0),
        },
    };
}

/** Mongo filter for one storefront customer's visible orders (mirrors myOrders.js rules). */
function customerOrdersFilter(storefrontId, customerId) {
    return {
        storefront: storefrontId,
        "storefrontCustomer.id": customerId,
        paymentFailedAt: null,
        $or: [{ status: { $ne: "pending_payment" } }, { "needsReview.flag": true }],
    };
}

/** Organization-only Mongo fragment for the storefront's product scope. Ids are returned as given. */
function scopeFilter(storefront) {
    const ids = storefront.allowedOrganizations || [];
    const includeUnassigned = storefront.includeUnassignedProducts !== false;
    if (ids.length === 0) {
        return includeUnassigned ? {} : { organization: { $ne: null } };
    }
    if (includeUnassigned) {
        return { $or: [{ organization: { $in: ids } }, { organization: null }] };
    }
    return { organization: { $in: ids } };
}

const timeOf = (value) => (value ? new Date(value).getTime() : 0);

/** Sort comparator: featured first, then sortOrder ascending, then addedAt ascending. */
function featuredCompare(a, b) {
    if (Boolean(a.featured) !== Boolean(b.featured)) {
        return a.featured ? -1 : 1;
    }
    const orderDiff = (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0);
    if (orderDiff !== 0) {
        return orderDiff;
    }
    return timeOf(a.addedAt) - timeOf(b.addedAt);
}

module.exports = {
    absolutizeUrl,
    assetBase,
    toStoreProduct,
    toCategoryView,
    toOrderItemView,
    toReservationView,
    toCustomerOrderSummary,
    toCustomerOrderDetail,
    customerOrdersFilter,
    scopeFilter,
    featuredCompare,
};
