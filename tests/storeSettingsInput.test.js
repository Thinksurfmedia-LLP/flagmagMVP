const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeSettingsInput, MAX_SETTINGS_TEXT, DEFAULT_SHIPPING_METHODS } = require("../src/lib/store/settingsInput.js");

test("accepts and trims valid settings", () => {
    const r = normalizeSettingsInput({ refundPolicy: "  30 days.  ", sizeGuideText: "S 36", sizeGuideImage: "/api/uploads/g.png" });
    assert.deepEqual(r, { ok: true, value: { refundPolicy: "30 days.", sizeGuideText: "S 36", sizeGuideImage: "/api/uploads/g.png" } });
});

test("omitted fields are left out of the value (partial save)", () => {
    assert.deepEqual(normalizeSettingsInput({}).value, {});
    assert.deepEqual(normalizeSettingsInput({ refundPolicy: "x" }).value, { refundPolicy: "x" });
});

test("null text fields clear to empty strings", () => {
    assert.deepEqual(normalizeSettingsInput({ sizeGuideText: null }).value, { sizeGuideText: "" });
});

test("rejects non-object bodies", () => {
    for (const body of [null, undefined, "x", 5, [], true]) {
        assert.equal(normalizeSettingsInput(body).ok, false);
    }
});

test("enforces text length limits", () => {
    const long = "a".repeat(MAX_SETTINGS_TEXT + 1);
    assert.equal(normalizeSettingsInput({ refundPolicy: long }).ok, false);
    assert.equal(normalizeSettingsInput({ sizeGuideText: long }).ok, false);
    assert.equal(normalizeSettingsInput({ refundPolicy: "a".repeat(MAX_SETTINGS_TEXT) }).ok, true);
});

test("rejects non-string text", () => {
    assert.equal(normalizeSettingsInput({ refundPolicy: 5 }).ok, false);
});

test("applies the product image URL rule", () => {
    for (const bad of ["https://evil.com/a.png", "/api/uploads/../x.png", "/api/uploads/%2e%2e/x", "/assets/images/a\\b.png", "/other/a.png", "/api/uploads/"]) {
        assert.equal(normalizeSettingsInput({ sizeGuideImage: bad }).ok, false, bad);
    }
    assert.equal(normalizeSettingsInput({ sizeGuideImage: "/assets/images/a.png" }).ok, true);
});

const method = (over = {}) => ({ name: "Standard", type: "ship", price: 10, minDays: 3, maxDays: 6, active: true, sortOrder: 0, ...over });
const ship = (methods) => normalizeSettingsInput({ shippingMethods: methods });

test("exports the default shipping methods", () => {
    assert.deepEqual(DEFAULT_SHIPPING_METHODS.map((m) => m._id), ["default-pickup", "default-standard", "default-express"]);
    assert.equal(DEFAULT_SHIPPING_METHODS[1].price, 10);
});

test("accepts valid shipping methods", () => {
    const r = ship([method(), method({ name: "Pickup", type: "pickup", price: 0, minDays: 0, maxDays: 0, sortOrder: 1 })]);
    assert.equal(r.ok, true);
    assert.equal(r.value.shippingMethods.length, 2);
    assert.equal(r.value.shippingMethods[0].name, "Standard");
});

test("validates shipping method fields", () => {
    for (const bad of [
        method({ name: "" }), method({ name: "a".repeat(61) }), method({ type: "air" }),
        method({ price: -1 }), method({ price: 1001 }), method({ price: "x" }),
        method({ minDays: 7, maxDays: 6 }), method({ minDays: 1.5 }), method({ maxDays: 61 }), method({ minDays: -1 }),
    ]) {
        assert.equal(ship([bad]).ok, false, JSON.stringify(bad));
    }
    assert.equal(ship([method({ name: "a".repeat(60), price: 1000, maxDays: 60 })]).ok, true);
});

test("rejects more than one active pickup method", () => {
    const p = (active) => method({ type: "pickup", price: 0, active });
    const r = ship([p(true), p(true)]);
    assert.equal(r.ok, false);
    assert.equal(r.error, "Only one pickup method can be active");
    assert.equal(ship([p(true), p(false)]).ok, true);
});

test("rejects more than 10 shipping methods", () => {
    assert.equal(ship(Array.from({ length: 11 }, () => method())).ok, false);
    assert.equal(ship(Array.from({ length: 10 }, () => method())).ok, true);
    assert.equal(ship("nope").ok, false);
});

test("validates tax rates", () => {
    const r = normalizeSettingsInput({ taxRates: { CA: 20.5 } });
    assert.equal(r.ok, false);
    assert.equal(r.error, "Tax rate for California must be between 0 and 20");
    assert.equal(normalizeSettingsInput({ taxRates: { CA: -1 } }).ok, false);
    assert.equal(normalizeSettingsInput({ taxRates: { ZZ: 5 } }).ok, false);
    assert.equal(normalizeSettingsInput({ taxRates: { CA: "abc" } }).ok, false);
    assert.equal(normalizeSettingsInput({ taxRates: [] }).ok, false);
});

test("rounds tax rates to two decimals and omits blanks/zeros", () => {
    const r = normalizeSettingsInput({ taxRates: { TX: "7.255", NY: "", CA: 0, FL: 20 } });
    assert.equal(r.ok, true);
    assert.deepEqual(r.value.taxRates, { TX: 7.26, FL: 20 });
});

test("validates gift wrap", () => {
    assert.deepEqual(normalizeSettingsInput({ giftWrap: { enabled: true, price: 5 } }).value.giftWrap, { enabled: true, price: 5 });
    assert.equal(normalizeSettingsInput({ giftWrap: { enabled: false, price: 0 } }).ok, true);
    assert.equal(normalizeSettingsInput({ giftWrap: { enabled: true, price: 100 } }).ok, true);
    assert.equal(normalizeSettingsInput({ giftWrap: { enabled: true, price: 100.01 } }).ok, false);
    assert.equal(normalizeSettingsInput({ giftWrap: { enabled: true, price: -1 } }).ok, false);
    assert.equal(normalizeSettingsInput({ giftWrap: { enabled: "yes", price: 5 } }).ok, false);
    assert.equal(normalizeSettingsInput({ giftWrap: null }).ok, false);
});

test("a text-only save has no shipping, tax or gift wrap keys", () => {
    const v = normalizeSettingsInput({ refundPolicy: "x" }).value;
    for (const k of ["shippingMethods", "taxRates", "giftWrap"]) assert.equal(k in v, false, k);
});
