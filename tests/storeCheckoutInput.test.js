const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeCheckoutInput } = require("../src/lib/store/checkoutInput.js");

const PRODUCT = "a".repeat(24);
const VARIANT = "b".repeat(24);

const shipBody = (address = {}, over = {}) => ({
    items: [{ productId: PRODUCT, variantId: VARIANT, qty: 2 }],
    contact: { name: "Jane Buyer", phone: "(617) 555-0100", email: "jane@example.com" },
    shippingMethodId: "default-standard",
    address: { fullAddress: "1 Beacon St", houseNo: "1", street: "Beacon St", city: "Boston", state: "MA", zip: "02108", ...address },
    giftWrap: true,
    couponCode: " save10 ",
    ...over,
});

const pickupBody = (pickup = {}) => ({
    items: [{ productId: PRODUCT, variantId: VARIANT, qty: 1 }],
    contact: { name: "Jane Buyer", phone: "617-555-0100", email: "jane@example.com" },
    shippingMethodId: "default-pickup",
    pickup: { state: "MA", city: "Boston", ...pickup },
});

test("a ship order with a leading-zero MA ZIP is accepted and keeps the ZIP as a string", () => {
    const r = normalizeCheckoutInput(shipBody(), { methodType: "ship" });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.value.address.zip, "02108");
    assert.equal(r.value.address.state, "MA");
    assert.equal(r.value.pickup, null);
    assert.equal(r.value.giftWrap, true);
    assert.equal(r.value.couponCode, "SAVE10");
    assert.equal(r.value.shippingMethodId, "default-standard");
    assert.deepEqual(r.value.items, [{ productId: PRODUCT, variantId: VARIANT, qty: 2 }]);
    assert.deepEqual(r.value.contact, { name: "Jane Buyer", phone: "(617) 555-0100", email: "jane@example.com" });
});

test("a ZIP from another state is rejected with the exact error", () => {
    const r = normalizeCheckoutInput(shipBody({ zip: "90210" }), { methodType: "ship" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "ZIP code doesn't match the state");
});

test("a ZIP+4 is accepted", () => {
    const r = normalizeCheckoutInput(shipBody({ zip: "02108-1234" }), { methodType: "ship" });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.value.address.zip, "02108-1234");
});

test("a malformed ZIP is rejected", () => {
    const r = normalizeCheckoutInput(shipBody({ zip: "2108" }), { methodType: "ship" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "Enter a valid ZIP code");
});

test("the country is forced to US whatever the client sends", () => {
    const r = normalizeCheckoutInput(shipBody({ country: "CA" }), { methodType: "ship" });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.value.address.country, "US");
});

test("a pickup order with a listed city is accepted and has no address", () => {
    const r = normalizeCheckoutInput(pickupBody(), { methodType: "pickup" });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.value.pickup, { state: "MA", city: "Boston" });
    assert.equal(r.value.address, null);
    assert.equal(r.value.giftWrap, false);
    assert.equal(r.value.couponCode, "");
});

test("a pickup city outside the state's list is rejected", () => {
    const r = normalizeCheckoutInput(pickupBody({ city: "Los Angeles" }), { methodType: "pickup" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "Choose a city from the list");
});

test("an unknown pickup state is rejected", () => {
    const r = normalizeCheckoutInput(pickupBody({ state: "ZZ" }), { methodType: "pickup" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "Choose a state");
});

test("an over-long contact name is rejected", () => {
    const body = shipBody({}, { contact: { name: "x".repeat(101), phone: "6175550100", email: "jane@example.com" } });
    const r = normalizeCheckoutInput(body, { methodType: "ship" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "Name must be 1–100 characters");
});

test("a phone with letters or too few digits is rejected", () => {
    for (const phone of ["call me", "12345"]) {
        const body = shipBody({}, { contact: { name: "Jane", phone, email: "jane@example.com" } });
        assert.equal(normalizeCheckoutInput(body, { methodType: "ship" }).error, "Enter a valid phone number");
    }
});

test("an invalid email is rejected", () => {
    const body = shipBody({}, { contact: { name: "Jane", phone: "6175550100", email: "jane@" } });
    assert.equal(normalizeCheckoutInput(body, { methodType: "ship" }).error, "Enter a valid email address");
});

test("a missing full address or city is rejected for ship orders", () => {
    assert.equal(normalizeCheckoutInput(shipBody({ fullAddress: "  " }), { methodType: "ship" }).error, "Enter your full address");
    assert.equal(normalizeCheckoutInput(shipBody({ city: "" }), { methodType: "ship" }).error, "Enter your city");
});

test("an invalid cart is rejected", () => {
    const bad = [[], [{ productId: "x", variantId: VARIANT, qty: 1 }], [{ productId: PRODUCT, variantId: VARIANT, qty: 0 }], "nope"];
    for (const items of bad) {
        assert.equal(normalizeCheckoutInput(shipBody({}, { items }), { methodType: "ship" }).error, "Invalid cart");
    }
});

test("an unknown method type is rejected", () => {
    const r = normalizeCheckoutInput(shipBody(), { methodType: "drone" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "Choose a shipping method");
});

test("a null body is rejected without throwing", () => {
    assert.equal(normalizeCheckoutInput(null, { methodType: "ship" }).ok, false);
});
