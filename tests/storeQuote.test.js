const test = require("node:test");
const assert = require("node:assert/strict");
const { buildQuote } = require("../src/lib/store/quote.js");

const PID = "1".repeat(24);
const V1 = "2".repeat(24);
const V2 = "3".repeat(24);
const NOW = new Date("2026-06-01T00:00:00Z");

const product = (over = {}) => ({
    _id: PID, name: "Jersey", slug: "jersey", subtitle: "Home", images: ["/a.jpg"], price: 40,
    status: "active", soldOutPolicy: "stop",
    variants: [
        { _id: V1, sku: "J-S", size: "S", color: "Red", colorHex: "#f00", stock: 10 },
        { _id: V2, sku: "J-M", size: "M", color: "Red", colorHex: "#f00", stock: 2 },
    ],
    ...over,
});
const settings = {
    shippingMethods: [
        { _id: "5".repeat(24), name: "Ground", type: "ship", price: 6, active: true },
        { _id: "6".repeat(24), name: "Pickup", type: "pickup", price: 0, active: true },
        { _id: "7".repeat(24), name: "Old", type: "ship", price: 9, active: false },
    ],
    taxRates: { CA: 7.25 },
    giftWrap: { enabled: true, price: 3 },
};
const base = (over = {}) => ({
    items: [{ productId: PID, variantId: V1, qty: 1 }], couponCode: "", products: [product()],
    coupon: null, settings, now: NOW, ...over,
});

test("archived product gives a line error and hasErrors", () => {
    const q = buildQuote(base({ products: [product({ status: "archived" })] }));
    assert.equal(q.lines[0].error, "This item is no longer available");
    assert.equal(q.hasErrors, true);
    assert.equal(q.totals.subtotal, 0);
});
test("archived product still populates display fields so the cart can name it", () => {
    const q = buildQuote(base({ products: [product({ status: "archived" })] }));
    const l = q.lines[0];
    assert.deepEqual([l.name, l.slug, l.image, l.subtitle, l.size, l.color], ["Jersey", "jersey", "/a.jpg", "Home", "S", "Red"]);
    assert.equal(l.unitPrice, 0);
    assert.equal(q.totals.subtotal, 0);
});
test("deleted variant keeps product display fields with empty size and color", () => {
    const q = buildQuote(base({ items: [{ productId: PID, variantId: "9".repeat(24), qty: 1 }] }));
    const l = q.lines[0];
    assert.deepEqual([l.name, l.slug, l.image, l.subtitle, l.size, l.color], ["Jersey", "jersey", "/a.jpg", "Home", "", ""]);
});
test("missing product keeps empty display fields", () => {
    const l = buildQuote(base({ products: [] })).lines[0];
    assert.deepEqual([l.name, l.slug, l.image, l.subtitle, l.size, l.color], ["", "", "", "", "", ""]);
});
test("missing product gives the same error", () => {
    assert.equal(buildQuote(base({ products: [] })).lines[0].error, "This item is no longer available");
});
test("deleted variant gives option error", () => {
    const q = buildQuote(base({ items: [{ productId: PID, variantId: "9".repeat(24), qty: 1 }] }));
    assert.equal(q.lines[0].error, "This option is no longer available");
});
test("stop policy over stock gives Only 2 left", () => {
    const q = buildQuote(base({ items: [{ productId: PID, variantId: V2, qty: 3 }] }));
    assert.equal(q.lines[0].error, "Only 2 left");
    assert.equal(q.hasErrors, true);
});
test("backorder policy reports backorderQty without error", () => {
    const q = buildQuote(base({ items: [{ productId: PID, variantId: V2, qty: 5 }], products: [product({ soldOutPolicy: "backorder" })] }));
    assert.equal(q.lines[0].error, "");
    assert.equal(q.lines[0].backorderQty, 3);
    assert.equal(q.totals.subtotal, 200);
});
test("error lines are excluded from totals", () => {
    const q = buildQuote(base({ items: [{ productId: PID, variantId: V1, qty: 2 }, { productId: PID, variantId: V2, qty: 9 }] }));
    assert.equal(q.totals.subtotal, 80);
});
test("bad coupon reports ok:false and no discount", () => {
    const q = buildQuote(base({ couponCode: "nope", coupon: null }));
    assert.equal(q.coupon.ok, false);
    assert.equal(q.coupon.code, "NOPE");
    assert.equal(q.coupon.message, "Coupon code not found");
    assert.equal(q.totals.discount, 0);
});
test("no coupon code gives coupon null", () => {
    assert.equal(buildQuote(base()).coupon, null);
});
test("valid coupon + pickup + CA tax gives expected totals", () => {
    const coupon = { code: "TEN", type: "percent", value: 10, active: true };
    const q = buildQuote(base({
        items: [{ productId: PID, variantId: V1, qty: 2 }], couponCode: "ten", coupon,
        shippingMethodId: "6".repeat(24), taxState: "CA",
    }));
    assert.deepEqual(q.coupon, { code: "TEN", ok: true, message: "", type: "percent", value: 10 });
    assert.equal(q.shippingMethod.name, "Pickup");
    assert.equal(q.taxRatePercent, 7.25);
    assert.equal(q.totals.subtotal, 80);
    assert.equal(q.totals.discount, 8);
    assert.equal(q.totals.shipping, 0);
    assert.equal(q.totals.tax, 5.22);
    assert.equal(q.totals.total, 77.22);
});
test("no shipping method id: null method, no methodError, shipping 0", () => {
    const q = buildQuote(base());
    assert.equal(q.shippingMethod, null);
    assert.equal(q.methodError, undefined);
    assert.equal(q.totals.shipping, 0);
});
test("unknown or inactive method gives methodError but not hasErrors", () => {
    for (const id of ["f".repeat(24), "7".repeat(24)]) {
        const q = buildQuote(base({ shippingMethodId: id }));
        assert.equal(q.shippingMethod, null);
        assert.equal(q.methodError, "Choose a shipping method");
        assert.equal(q.totals.shipping, 0);
        assert.equal(q.hasErrors, false);
    }
});
test("shipping method price applies; invalid taxState means no tax", () => {
    const q = buildQuote(base({ shippingMethodId: "5".repeat(24), taxState: "ZZ" }));
    assert.equal(q.totals.shipping, 6);
    assert.equal(q.taxRatePercent, 0);
    assert.equal(q.totals.tax, 0);
});
test("gift wrap applies only when enabled", () => {
    assert.equal(buildQuote(base({ giftWrap: true })).totals.giftWrap, 3);
    assert.equal(buildQuote(base({ giftWrap: true, settings: { ...settings, giftWrap: { enabled: false, price: 3 } } })).totals.giftWrap, 0);
});
test("unit prices come from products, never from items", () => {
    const q = buildQuote(base({ items: [{ productId: PID, variantId: V1, qty: 1, unitPrice: 0.01, price: 0.01 }] }));
    assert.equal(q.lines[0].unitPrice, 40);
    assert.equal(q.totals.subtotal, 40);
});
test("duplicate variant lines are merged", () => {
    const q = buildQuote(base({ items: [{ productId: PID, variantId: V1, qty: 2 }, { productId: PID, variantId: V1, qty: 3 }] }));
    assert.equal(q.lines.length, 1);
    assert.equal(q.lines[0].qty, 5);
});
test("line carries product and variant display fields", () => {
    const l = buildQuote(base()).lines[0];
    assert.deepEqual(
        [l.name, l.slug, l.image, l.subtitle, l.size, l.color, l.sku],
        ["Jersey", "jersey", "/a.jpg", "Home", "S", "Red", "J-S"]
    );
});
