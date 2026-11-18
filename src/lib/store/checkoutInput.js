// Checkout body validation (pure). Server-only: usGeo.js carries the ZIP data.

const { isUsState, normalizeZip, zipMatchesState, citiesForState } = require("./usGeo.js");
const { normalizeCode } = require("./couponRules.js");

const MAX_LINES = 50;
const MAX_QTY = 99;
const HEX_ID_RE = /^[a-f0-9]{24}$/i;
const PHONE_RE = /^[0-9+()\-\s.]{7,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL = 200;
const MAX_METHOD_ID = 100;

const str = (v) => (typeof v === "string" ? v.trim() : "");
const fail = (error) => ({ ok: false, value: null, error });

const isValidItem = (i) =>
    i && typeof i === "object" && HEX_ID_RE.test(i.productId) && HEX_ID_RE.test(i.variantId)
    && Number.isInteger(i.qty) && i.qty >= 1 && i.qty <= MAX_QTY;

function readItems(items) {
    if (!Array.isArray(items) || items.length < 1 || items.length > MAX_LINES || !items.every(isValidItem)) return null;
    return items.map((i) => ({ productId: i.productId, variantId: i.variantId, qty: i.qty }));
}

function readContact(raw) {
    const c = raw && typeof raw === "object" ? raw : {};
    const name = str(c.name);
    const phone = str(c.phone);
    const email = str(c.email);
    if (name.length < 1 || name.length > 100) return { error: "Name must be 1–100 characters" };
    if (!PHONE_RE.test(phone)) return { error: "Enter a valid phone number" };
    if (email.length > MAX_EMAIL || !EMAIL_RE.test(email)) return { error: "Enter a valid email address" };
    return { value: { name, phone, email } };
}

function readAddress(raw) {
    const a = raw && typeof raw === "object" ? raw : {};
    const fullAddress = str(a.fullAddress);
    const houseNo = str(a.houseNo);
    const street = str(a.street);
    const city = str(a.city);
    const state = str(a.state).toUpperCase();
    const zip = str(a.zip);
    if (fullAddress.length < 1 || fullAddress.length > 200) return { error: "Enter your full address" };
    if (houseNo.length > 50) return { error: "House No. is too long" };
    if (street.length > 200) return { error: "Street name is too long" };
    if (city.length < 1 || city.length > 100) return { error: "Enter your city" };
    if (!isUsState(state)) return { error: "Choose a state" };
    const zip5 = normalizeZip(zip);
    if (!zip5) return { error: "Enter a valid ZIP code" };
    if (!zipMatchesState(zip5, state)) return { error: "ZIP code doesn't match the state" };
    // The ZIP is kept as entered (5 digits or ZIP+4) once validated; it always stays a string.
    return { value: { fullAddress, houseNo, street, city, state, zip, country: "US" } };
}

function readPickup(raw) {
    const p = raw && typeof raw === "object" ? raw : {};
    const state = str(p.state).toUpperCase();
    if (!isUsState(state)) return { error: "Choose a state" };
    const wanted = str(p.city).toLowerCase();
    const city = wanted ? citiesForState(state).find((c) => c.toLowerCase() === wanted) : undefined;
    if (!city) return { error: "Choose a city from the list" };
    return { value: { state, city } };
}

/**
 * Validate and normalize a checkout body for the chosen method type ("ship" | "pickup").
 * @returns {{ ok: boolean, value: object|null, error: string }}
 */
function normalizeCheckoutInput(body, { methodType } = {}) {
    const b = body && typeof body === "object" ? body : {};
    if (methodType !== "ship" && methodType !== "pickup") return fail("Choose a shipping method");

    const items = readItems(b.items);
    if (!items) return fail("Invalid cart");

    const contact = readContact(b.contact);
    if (contact.error) return fail(contact.error);

    const place = methodType === "ship" ? readAddress(b.address) : readPickup(b.pickup);
    if (place.error) return fail(place.error);

    return {
        ok: true,
        error: "",
        value: {
            contact: contact.value,
            address: methodType === "ship" ? place.value : null,
            pickup: methodType === "pickup" ? place.value : null,
            giftWrap: b.giftWrap === true,
            couponCode: typeof b.couponCode === "string" ? normalizeCode(b.couponCode) : "",
            shippingMethodId: str(b.shippingMethodId).slice(0, MAX_METHOD_ID),
            items,
        },
    };
}

module.exports = { normalizeCheckoutInput };
