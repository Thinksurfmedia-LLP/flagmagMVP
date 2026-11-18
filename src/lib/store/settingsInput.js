// Input validation for store-wide settings. Pure CommonJS with relative
// requires only, so it runs under `node --test`.

const { isAllowedImage } = require("./productInput.js");
const { US_STATES, isUsState } = require("./usStates.js");

const MAX_SETTINGS_TEXT = 5000;
const MAX_METHODS = 10;
const MAX_METHOD_NAME = 60;
const MAX_METHOD_PRICE = 1000;
const MAX_DAYS = 60;
const MAX_TAX_RATE = 20;
const MAX_GIFT_WRAP_PRICE = 100;

const DEFAULT_SHIPPING_METHODS = [
    { _id: "default-pickup", name: "Pickup at ground", type: "pickup", price: 0, minDays: 0, maxDays: 0, active: true, sortOrder: 0 },
    { _id: "default-standard", name: "Standard", type: "ship", price: 10, minDays: 3, maxDays: 6, active: true, sortOrder: 1 },
    { _id: "default-express", name: "Express 3-Day", type: "ship", price: 20, minDays: 3, maxDays: 3, active: true, sortOrder: 2 },
];

const fail = (error) => ({ ok: false, error });

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const toNumber = (v) => (typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN);
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const inRange = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const isDays = (n) => Number.isInteger(n) && n >= 0 && n <= MAX_DAYS;

function readText(raw, label) {
    if (raw === undefined || raw === null) return { ok: true, value: "" };
    if (typeof raw !== "string") return fail(`${label} must be text`);
    const value = raw.trim();
    if (value.length > MAX_SETTINGS_TEXT) {
        return fail(`${label} must be ${MAX_SETTINGS_TEXT} characters or fewer`);
    }
    return { ok: true, value };
}

function readMethod(raw, index) {
    const label = `Shipping method ${index + 1}`;
    if (!isPlainObject(raw)) return fail(`${label} is invalid`);
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (name.length < 1 || name.length > MAX_METHOD_NAME) {
        return fail(`${label}: name must be 1-${MAX_METHOD_NAME} characters`);
    }
    if (raw.type !== "ship" && raw.type !== "pickup") return fail(`${label}: type must be ship or pickup`);
    const price = toNumber(raw.price);
    if (!inRange(price, 0, MAX_METHOD_PRICE)) return fail(`${label}: price must be between 0 and ${MAX_METHOD_PRICE}`);
    const minDays = toNumber(raw.minDays);
    const maxDays = toNumber(raw.maxDays);
    if (!isDays(minDays) || !isDays(maxDays)) return fail(`${label}: days must be whole numbers from 0 to ${MAX_DAYS}`);
    if (minDays > maxDays) return fail(`${label}: min days cannot exceed max days`);
    const order = toNumber(raw.sortOrder);
    const sortOrder = Number.isFinite(order) ? Math.trunc(order) : index;
    const method = { name, type: raw.type, price: round2(price), minDays, maxDays, active: raw.active !== false, sortOrder };
    if (typeof raw._id === "string" && raw._id) method._id = raw._id;
    return { ok: true, value: method };
}

function readShippingMethods(raw) {
    if (!Array.isArray(raw)) return fail("Shipping methods must be a list");
    if (raw.length > MAX_METHODS) return fail(`At most ${MAX_METHODS} shipping methods are allowed`);
    const methods = [];
    for (let i = 0; i < raw.length; i += 1) {
        const m = readMethod(raw[i], i);
        if (!m.ok) return m;
        methods.push(m.value);
    }
    if (methods.filter((m) => m.type === "pickup" && m.active).length > 1) {
        return fail("Only one pickup method can be active");
    }
    return { ok: true, value: methods };
}

function readTaxRates(raw) {
    if (!isPlainObject(raw)) return fail("Tax rates must be an object");
    const rates = {};
    for (const [key, entry] of Object.entries(raw)) {
        const code = key.toUpperCase();
        if (!isUsState(code)) return fail(`Unknown state: ${key}`);
        if (entry === "" || entry === null) continue;
        const rate = toNumber(entry);
        if (!inRange(rate, 0, MAX_TAX_RATE)) {
            const name = US_STATES.find((s) => s.code === code).name;
            return fail(`Tax rate for ${name} must be between 0 and ${MAX_TAX_RATE}`);
        }
        const rounded = round2(rate);
        if (rounded > 0) rates[code] = rounded;
    }
    return { ok: true, value: rates };
}

function readGiftWrap(raw) {
    if (!isPlainObject(raw)) return fail("Gift wrap must be an object");
    if (typeof raw.enabled !== "boolean") return fail("Gift wrap enabled must be true or false");
    const price = toNumber(raw.price);
    if (!inRange(price, 0, MAX_GIFT_WRAP_PRICE)) return fail(`Gift wrap price must be between 0 and ${MAX_GIFT_WRAP_PRICE}`);
    return { ok: true, value: { enabled: raw.enabled, price: round2(price) } };
}

const TEXT_FIELDS = [
    ["refundPolicy", "Refund policy"],
    ["sizeGuideText", "Size guide text"],
    ["sizeGuideImage", "Size guide image"],
];

const SECTION_READERS = [
    ["shippingMethods", readShippingMethods],
    ["taxRates", readTaxRates],
    ["giftWrap", readGiftWrap],
];

// Keys omitted from the body are omitted from `value`, so a partial save never wipes other sections.
function normalizeSettingsInput(body) {
    if (!isPlainObject(body)) return fail("Invalid request body");
    const value = {};
    for (const [key, label] of TEXT_FIELDS) {
        if (body[key] === undefined) continue;
        const text = readText(body[key], label);
        if (!text.ok) return text;
        value[key] = text.value;
    }
    if (value.sizeGuideImage && !isAllowedImage(value.sizeGuideImage)) {
        return fail("Image URL must start with /api/uploads/ or /assets/images/");
    }
    for (const [key, read] of SECTION_READERS) {
        if (body[key] === undefined) continue;
        const section = read(body[key]);
        if (!section.ok) return section;
        value[key] = section.value;
    }
    return { ok: true, value };
}

module.exports = { normalizeSettingsInput, MAX_SETTINGS_TEXT, DEFAULT_SHIPPING_METHODS };
