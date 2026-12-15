const test = require("node:test");
const assert = require("node:assert/strict");
const rules = require("../src/lib/storefront/confirmRules.js");
const shapes = require("../src/lib/storefront/shapes.js");
const ledger = require("../src/lib/storefront/ledger.js");

const OID = "64b7f0c2a1b2c3d4e5f607aa";
const OID2 = "64b7f0c2a1b2c3d4e5f607bb";
const ORG = "64b7f0c2a1b2c3d4e5f607cc";
const BASE = "https://flagmag.example/";

const STORE_PRODUCT_KEYS = [
    "_id", "slug", "name", "subtitle", "shortDescription", "description", "highlight", "details", "specsCare",
    "price", "compareAtPrice", "images", "colorImages", "variants", "soldOutPolicy", "newBadge", "tags",
    "createdAt", "ratingAvg", "ratingCount", "category", "featured", "sortOrder",
];
const CUSTOMER_ORDER_DETAIL_KEYS = [
    "id", "number", "createdAt", "paidAt", "status", "statusLabel", "itemCount", "total", "needsReview",
    "items", "fulfillment", "contact", "giftWrap", "totals", "payment",
];
const LEDGER_ROW_KEYS = [
    "orderId", "number", "paidAt", "orderStatus", "total", "amountOwed", "commissionPercent", "settlementStatus",
    "settledAt", "reference", "batchId", "customerEmail", "customerName", "captureId", "cancelledAfterSettlement",
];

const sortedKeys = (obj) => Object.keys(obj).sort();

function sampleOrder(overrides = {}) {
    return {
        _id: OID,
        number: "XF-000001",
        createdAt: new Date("2026-12-01T10:00:00Z"),
        paidAt: new Date("2026-12-01T10:05:00Z"),
        status: "paid",
        source: "storefront",
        totals: { subtotal: 40, discount: 0, giftWrap: 0, shipping: 2.5, taxRate: 7, tax: 2.98, total: 45.48 },
        items: [{
            product: OID2, variantId: OID, name: "Tee", slug: "tee", image: "/api/uploads/tee.jpg",
            sku: "TEE-M", size: "M", color: "Red", unitPrice: 20, qty: 2, backorderedQty: 0,
        }],
        fulfillment: {
            type: "ship", methodName: "Standard", price: 2.5,
            address: { fullAddress: "1 Main", houseNo: "1", street: "Main", city: "X", state: "CA", zip: "90001" },
            pickup: null,
            tracking: { carrier: "UPS", number: "1Z", url: "https://ups.example/1Z" },
        },
        giftWrap: { selected: false, price: 0 },
        contact: { name: "Pat", phone: "555", email: "pat@example.com" },
        needsReview: { flag: false, reasons: [] },
        history: [{ status: "paid" }],
        cartHash: "abc",
        user: null,
        idempotencyKey: "secret-key-value-123",
        settlement: { status: "unsettled", amountOwed: 45.48, commissionPercent: 0 },
        paypal: { orderId: "P1", captureId: "C1" },
        storefrontCustomer: { id: OID, email: "pat@example.com", name: "Pat" },
        externalPayment: { paypalOrderId: "5O190127TN364715T", captureId: "3C679366HH908993F", capturedAmount: 45.48 },
        ...overrides,
    };
}

function sampleProduct() {
    return {
        _id: OID2,
        slug: "tee",
        name: "Tee",
        subtitle: "Soft",
        shortDescription: "Short",
        description: "Long",
        highlight: "Hi",
        details: "Details",
        specsCare: "Care",
        price: 20,
        compareAtPrice: 25,
        images: ["/api/uploads/tee.jpg"],
        colorImages: [{ color: "Red", image: "/api/uploads/tee-red.jpg" }],
        variants: [{ _id: OID, sku: "TEE-M-RED", size: "M", color: "Red", colorHex: "#ff0000", stock: 4, stockOriginal: 9 }],
        soldOutPolicy: "stop",
        newBadge: "auto",
        tags: ["summer"],
        createdAt: new Date("2026-11-01T00:00:00Z"),
        ratingAvg: 4.5,
        ratingCount: 2,
        category: { _id: OID, name: "Tops", slug: "tops" },
        status: "active",
        organization: null,
    };
}

// ---------------------------------------------------------------- confirmDecision

test("confirm on a paid order with the same capture is already_confirmed", () => {
    const order = sampleOrder({ status: "paid" });
    assert.equal(rules.confirmDecision(order, { captureId: "3C679366HH908993F" }), "already_confirmed");
});

test("confirm on a paid order with a different capture is capture_conflict", () => {
    assert.equal(rules.confirmDecision(sampleOrder({ status: "paid" }), { captureId: "OTHER-CAPTURE" }), "capture_conflict");
});

test("confirm on a cancelled order is order_cancelled even with the same capture", () => {
    const order = sampleOrder({ status: "cancelled" });
    assert.equal(rules.confirmDecision(order, { captureId: "3C679366HH908993F" }), "order_cancelled");
});

test("confirm on a missing order is not_found", () => {
    assert.equal(rules.confirmDecision(null, { captureId: "x" }), "not_found");
});

test("confirm on a non-pending order is bad_state", () => {
    const order = sampleOrder({ status: "weird", externalPayment: {} });
    assert.equal(rules.confirmDecision(order, { captureId: "NEW-CAPTURE" }), "bad_state");
    assert.equal(rules.confirmDecision(sampleOrder({ status: "shipped" }), { captureId: "NEW-CAPTURE" }), "capture_conflict");
});

test("confirm with a different recorded capture on a pending order is capture_conflict", () => {
    const order = sampleOrder({ status: "pending_payment" });
    assert.equal(rules.confirmDecision(order, { captureId: "NEW-CAPTURE" }), "capture_conflict");
});

test("confirm on a pending order with no capture recorded proceeds", () => {
    const order = sampleOrder({ status: "pending_payment", externalPayment: {} });
    assert.equal(rules.confirmDecision(order, { captureId: "NEW-CAPTURE" }), "proceed");
});

// ---------------------------------------------------------------- paymentCheck

test("paymentCheck passes a matching USD completed capture", () => {
    const order = sampleOrder({ totals: { total: 45.48 } });
    assert.equal(rules.paymentCheck(order, { currency: "USD", capturedAmount: 45.48, captureStatus: "COMPLETED" }), "ok");
});

test("paymentCheck flags a cents mismatch and a non-USD currency", () => {
    const order = sampleOrder({ totals: { total: 45.48 } });
    assert.equal(rules.paymentCheck(order, { currency: "USD", capturedAmount: 45.49, captureStatus: "COMPLETED" }), "amount_mismatch");
    assert.equal(rules.paymentCheck(order, { currency: "EUR", capturedAmount: 45.48, captureStatus: "COMPLETED" }), "amount_mismatch");
});

test("paymentCheck reports a PENDING capture as payment_pending when the amount matches", () => {
    const order = sampleOrder({ totals: { total: 10 } });
    assert.equal(rules.paymentCheck(order, { currency: "USD", capturedAmount: 10, captureStatus: "PENDING" }), "payment_pending");
});

// ---------------------------------------------------------------- prepareDecision / releaseDecision

test("prepareDecision covers every branch", () => {
    assert.equal(rules.prepareDecision(null), "not_found");
    assert.equal(rules.prepareDecision(sampleOrder({ status: "cancelled" })), "order_cancelled");
    assert.equal(rules.prepareDecision(sampleOrder({ status: "paid" })), "already_captured");
    assert.equal(rules.prepareDecision(sampleOrder({ status: "pending_payment", externalPayment: { captureId: "C" } })), "already_captured");
    assert.equal(rules.prepareDecision(sampleOrder({ status: "shipped", externalPayment: {} })), "already_captured");
    assert.equal(rules.prepareDecision(sampleOrder({ status: "weird", externalPayment: {} })), "bad_state");
    assert.equal(rules.prepareDecision(sampleOrder({ status: "pending_payment", externalPayment: {}, paymentFailedAt: new Date() })), "bad_state");
    assert.equal(rules.prepareDecision(sampleOrder({ status: "pending_payment", externalPayment: {}, reservation: { stockHeld: true } })), "extend");
    assert.equal(rules.prepareDecision(sampleOrder({ status: "pending_payment", externalPayment: {}, reservation: { stockHeld: false } })), "retake");
});

test("releaseDecision covers every branch", () => {
    assert.equal(rules.releaseDecision(null), "not_found");
    assert.equal(rules.releaseDecision(sampleOrder({ externalPayment: { captureId: "C" } })), "already_captured");
    assert.equal(rules.releaseDecision(sampleOrder({ status: "pending_payment", externalPayment: {}, reservation: { stockHeld: true } })), "release");
    assert.equal(rules.releaseDecision(sampleOrder({ status: "cancelled", externalPayment: {}, reservation: { stockHeld: false } })), "noop");
});

// ---------------------------------------------------------------- shortLines

test("shortLines reports only non-backorder lines that were not fully taken", () => {
    const items = [
        { product: OID, variantId: OID2, name: "A", qty: 3 },
        { product: OID2, variantId: OID, name: "B", qty: 2 },
        { product: OID, variantId: OID, name: "C", qty: 5 },
    ];
    const lines = rules.shortLines(items, [
        { taken: 3, policy: "stop" },
        { taken: 1, policy: "stop" },
        { taken: 0, policy: "backorder" },
    ]);
    assert.deepEqual(lines, [{
        index: 1, productId: OID2, variantId: OID, name: "B", requested: 2, available: 1,
    }]);
});

// ---------------------------------------------------------------- shapes: scope, featured, urls

test("scopeFilter returns the four documented cases", () => {
    assert.deepEqual(shapes.scopeFilter({ allowedOrganizations: [], includeUnassignedProducts: true }), {});
    assert.deepEqual(shapes.scopeFilter({ allowedOrganizations: [], includeUnassignedProducts: false }), { organization: { $ne: null } });
    assert.deepEqual(shapes.scopeFilter({ allowedOrganizations: [ORG], includeUnassignedProducts: true }), {
        $or: [{ organization: { $in: [ORG] } }, { organization: null }],
    });
    assert.deepEqual(shapes.scopeFilter({ allowedOrganizations: [ORG], includeUnassignedProducts: false }), {
        organization: { $in: [ORG] },
    });
});

test("featuredCompare sorts featured first, then sortOrder, then addedAt", () => {
    const list = [
        { name: "c", featured: false, sortOrder: 0, addedAt: "2026-01-01" },
        { name: "b", featured: true, sortOrder: 20, addedAt: "2026-01-02" },
        { name: "a", featured: true, sortOrder: 10, addedAt: "2026-01-03" },
        { name: "d", featured: false, sortOrder: 0, addedAt: "2025-12-31" },
    ];
    assert.deepEqual(list.sort(shapes.featuredCompare).map((x) => x.name), ["a", "b", "d", "c"]);
});

test("absolutizeUrl prefixes site-relative paths only", () => {
    assert.equal(shapes.absolutizeUrl("/api/uploads/a.jpg", BASE), "https://flagmag.example/api/uploads/a.jpg");
    assert.equal(shapes.absolutizeUrl("//cdn.example/a.jpg", BASE), "//cdn.example/a.jpg");
    assert.equal(shapes.absolutizeUrl("/a.jpg", ""), "/a.jpg");
    assert.equal(shapes.absolutizeUrl("https://x.example/a.jpg", BASE), "https://x.example/a.jpg");
});

test("assetBase prefers STOREFRONT_ASSET_BASE_URL then STORE_SITE_URL", () => {
    assert.equal(shapes.assetBase({ STOREFRONT_ASSET_BASE_URL: " https://a.example ", STORE_SITE_URL: "https://b.example" }), "https://a.example");
    assert.equal(shapes.assetBase({ STORE_SITE_URL: "https://b.example" }), "https://b.example");
    assert.equal(shapes.assetBase({}), "");
});

// ---------------------------------------------------------------- shapes: key-list fixtures

test("toStoreProduct has exactly the StoreProduct keys and absolutizes images", () => {
    const view = shapes.toStoreProduct(sampleProduct(), { featured: true, sortOrder: 30 }, BASE);
    assert.deepEqual(sortedKeys(view), [...STORE_PRODUCT_KEYS].sort());
    assert.deepEqual(view.images, ["https://flagmag.example/api/uploads/tee.jpg"]);
    assert.equal(view.colorImages[0].image, "https://flagmag.example/api/uploads/tee-red.jpg");
    assert.equal(view.featured, true);
    assert.equal(view.sortOrder, 30);
    assert.deepEqual(view.category, { _id: OID, name: "Tops", slug: "tops" });
    assert.deepEqual(sortedKeys(view.variants[0]), ["_id", "color", "colorHex", "size", "sku", "stock"]);
});

test("toStoreProduct defaults selection fields and null category when unpopulated", () => {
    const product = { ...sampleProduct(), category: OID };
    const view = shapes.toStoreProduct(product, undefined, BASE);
    assert.equal(view.featured, false);
    assert.equal(view.sortOrder, 0);
    assert.equal(view.category, null);
    assert.equal(view.compareAtPrice, 25);
});

test("toCustomerOrderDetail has exactly the CustomerOrderDetail keys", () => {
    const view = shapes.toCustomerOrderDetail(sampleOrder(), BASE);
    assert.deepEqual(sortedKeys(view), [...CUSTOMER_ORDER_DETAIL_KEYS].sort());
    assert.equal(view.payment.captureId, "3C679366HH908993F");
    assert.equal(view.fulfillment.address.country, "United States");
});

test("toCustomerOrderDetail strips private and settlement fields", () => {
    const serialized = JSON.stringify(shapes.toCustomerOrderDetail(sampleOrder(), BASE));
    for (const secret of ["history", "cartHash", "idempotencyKey", "secret-key-value-123", "settlement", "paypal", "storefrontCustomer", "user"]) {
        assert.equal(serialized.includes(`"${secret}"`), false, `leaked ${secret}`);
    }
    assert.equal(serialized.includes("secret-key-value-123"), false);
});

test("toCustomerOrderDetail returns null tracking when every tracking field is empty", () => {
    const order = sampleOrder({ fulfillment: { type: "pickup", methodName: "Pick up", price: 0, pickup: { state: "CA", city: "LA" }, tracking: { carrier: "", number: "", url: "" } } });
    const view = shapes.toCustomerOrderDetail(order, BASE);
    assert.equal(view.fulfillment.tracking, null);
    assert.deepEqual(view.fulfillment.pickup, { state: "CA", city: "LA" });
    assert.equal(view.fulfillment.address, null);
});

test("toLedgerRow has exactly the LedgerRow keys and reads the storefront fields", () => {
    const order = sampleOrder({
        status: "cancelled",
        settlement: { status: "settled", amountOwed: 45.48, commissionPercent: 0, batch: OID2, reference: "WIRE-1", settledAt: new Date("2026-12-02T00:00:00Z") },
    });
    const row = ledger.toLedgerRow(order);
    assert.deepEqual(sortedKeys(row), [...LEDGER_ROW_KEYS].sort());
    assert.equal(row.orderId, OID);
    assert.equal(row.batchId, OID2);
    assert.equal(row.cancelledAfterSettlement, true);
    assert.equal(row.customerEmail, "pat@example.com");
    assert.equal(row.captureId, "3C679366HH908993F");
});

test("toLedgerRow defaults settlementStatus to none for an unsettled legacy order", () => {
    const row = ledger.toLedgerRow({ _id: OID, number: "FM-1", status: "paid", totals: { total: 5 } });
    assert.equal(row.settlementStatus, "none");
    assert.equal(row.batchId, null);
    assert.equal(row.settledAt, null);
    assert.equal(row.cancelledAfterSettlement, false);
});

test("toReservationView marks the hold active only while pending, held and not declined", () => {
    const held = sampleOrder({ status: "pending_payment", reservation: { stockHeld: true, expiresAt: new Date("2026-12-09T00:15:00Z"), releaseReason: "" } });
    assert.equal(shapes.toReservationView(held, BASE).reservation.active, true);
    assert.equal(shapes.toReservationView({ ...held, paymentFailedAt: new Date() }, BASE).reservation.active, false);
    assert.equal(shapes.toReservationView({ ...held, status: "paid" }, BASE).reservation.active, false);
    assert.equal(shapes.toReservationView({ ...held, reservation: { stockHeld: false } }, BASE).reservation.active, false);
});

test("toReservationView exposes the expiry as ISO text and absolutizes item images", () => {
    const order = sampleOrder({ status: "pending_payment", reservation: { stockHeld: true, expiresAt: new Date("2026-12-09T00:15:00Z") } });
    const view = shapes.toReservationView(order, BASE);
    assert.equal(view.reservation.expiresAt, "2026-12-09T00:15:00.000Z");
    assert.equal(view.items[0].image, "https://flagmag.example/api/uploads/tee.jpg");
    assert.equal(view.items[0].productId, OID2);
});

test("toCustomerOrderSummary reports item count and status label", () => {
    const summary = shapes.toCustomerOrderSummary(sampleOrder());
    assert.equal(summary.itemCount, 2);
    assert.equal(summary.statusLabel, "Paid");
    assert.equal(summary.total, 45.48);
    assert.equal(summary.paidAt, "2026-12-01T10:05:00.000Z");
});

test("customerOrdersFilter scopes to the storefront customer and hides dead and unflagged pending orders", () => {
    assert.deepEqual(shapes.customerOrdersFilter(OID, OID2), {
        storefront: OID,
        "storefrontCustomer.id": OID2,
        paymentFailedAt: null,
        $or: [{ status: { $ne: "pending_payment" } }, { "needsReview.flag": true }],
    });
});
