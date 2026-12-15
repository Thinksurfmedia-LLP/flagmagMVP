// Input validation for storefront admin and API bodies. Every normalizer
// returns { ok: true, value } or { ok: false, error }.

const HEX24 = /^[a-f0-9]{24}$/i;
const MAX_SELECTION = 500;
const MAX_ORGANIZATIONS = 100;
const IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{16,100}$/;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const ORDER_PREFIX_RE = /^[A-Z]{2,4}-$/;
const PAYPAL_ID_RE = /^[A-Za-z0-9-]{6,64}$/;
const CURRENCY_RE = /^[A-Z]{3}$/;
const RELEASE_REASONS = ["buyer_cancelled", "payment_failed", "superseded"];
const MAX_SETTLE_ORDERS = 500;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const SORT_ORDER_MAX = 1000000;
const DEFAULT_SORT_STEP = 10;
const EMAIL_MAX = 254;
const NAME_MAX = 100;
const SF_NAME_MAX = 80;
const NOTE_MAX = 500;
const REFERENCE_MAX = 100;
const CARRIER_MAX = 50;
const TRACKING_NUMBER_MAX = 100;
const TRACKING_URL_MAX = 500;

const DEFAULT_SETTINGS = {
    commissionPercent: 0,
    reservationMinutes: 15,
    maxActiveHolds: 200,
    readLimitPerMinute: 6000,
    writeLimitPerMinute: 600,
    maxUnsettledAmount: 2000,
    active: true,
    allowedOrganizations: [],
    includeUnassignedProducts: true,
};

const fail = (error) => ({ ok: false, error });
const ok = (value) => ({ ok: true, value });
const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/** Accepts finite numbers and numeric strings; returns NaN for anything else. */
function toNumber(raw) {
    if (typeof raw === "string" && raw.trim() !== "") {
        return Number(raw);
    }
    return typeof raw === "number" ? raw : NaN;
}

function hasAtMostTwoDecimals(n) {
    return Math.abs(Math.round(n * 100) / 100 - n) < 1e-9;
}

/** Range-checked number; `integer` and `twoDecimals` are optional constraints. */
function numberRule(label, { min, max, integer = false, twoDecimals = false }) {
    return (raw) => {
        const n = toNumber(raw);
        const valid = Number.isFinite(n)
            && n >= min
            && n <= max
            && (!integer || Number.isInteger(n))
            && (!twoDecimals || hasAtMostTwoDecimals(n));
        return valid ? ok(n) : fail(`${label} must be between ${min} and ${max}`);
    };
}

function boolRule(label) {
    return (raw) => (typeof raw === "boolean" ? ok(raw) : fail(`${label} must be true or false`));
}

/** Trimmed string, 1..max characters. */
function trimmedText(raw, max) {
    if (typeof raw !== "string") {
        return null;
    }
    const value = raw.trim();
    return value.length >= 1 && value.length <= max ? value : null;
}

/** Deduplicated list of lowercased 24-hex ids; first occurrence wins. */
function normalizeIdList(raw, { min = 0, max }) {
    if (!Array.isArray(raw) || raw.length < min || raw.length > max) {
        return fail(`Provide between ${min} and ${max} ids`);
    }
    const seen = new Set();
    const ids = [];
    for (const item of raw) {
        if (typeof item !== "string" || !HEX24.test(item)) {
            return fail("Invalid id in list");
        }
        const id = item.toLowerCase();
        if (!seen.has(id)) {
            seen.add(id);
            ids.push(id);
        }
    }
    return ok(ids);
}

// ---------------------------------------------------------------- selection

function normalizeSelectionEntry(item, index) {
    if (!isPlainObject(item) || typeof item.productId !== "string" || !HEX24.test(item.productId)) {
        return fail("Invalid product id in selection");
    }
    const sortOrder = item.sortOrder === undefined || item.sortOrder === ""
        ? index * DEFAULT_SORT_STEP
        : toNumber(item.sortOrder);
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > SORT_ORDER_MAX) {
        return fail(`Sort order must be a whole number from 0 to ${SORT_ORDER_MAX}`);
    }
    return ok({ productId: item.productId.toLowerCase(), sortOrder, featured: item.featured === true });
}

/**
 * Selection save body: { version, items: [{ productId, sortOrder?, featured? }] }.
 * Duplicate product ids keep their first entry. An empty list is allowed (clears the selection).
 */
function normalizeSelectionInput(body) {
    if (!isPlainObject(body)) {
        return fail("Invalid selection");
    }
    if (!Number.isInteger(body.version) || body.version < 0) {
        return fail("Version must be a whole number of 0 or more");
    }
    if (!Array.isArray(body.items)) {
        return fail("Items must be a list");
    }
    if (body.items.length > MAX_SELECTION) {
        return fail(`A storefront can sell at most ${MAX_SELECTION} products`);
    }
    const seen = new Set();
    const items = [];
    for (let index = 0; index < body.items.length; index += 1) {
        const entry = normalizeSelectionEntry(body.items[index], index);
        if (!entry.ok) {
            return entry;
        }
        if (!seen.has(entry.value.productId)) {
            seen.add(entry.value.productId);
            items.push(entry.value);
        }
    }
    return ok({ version: body.version, items });
}

// ---------------------------------------------------------------- storefront settings

const SETTING_RULES = {
    commissionPercent: numberRule("Commission percent", { min: 0, max: 100, twoDecimals: true }),
    reservationMinutes: numberRule("Reservation minutes", { min: 10, max: 120, integer: true }),
    maxActiveHolds: numberRule("Max active holds", { min: 10, max: 5000, integer: true }),
    readLimitPerMinute: numberRule("Read limit per minute", { min: 60, max: 100000, integer: true }),
    writeLimitPerMinute: numberRule("Write limit per minute", { min: 10, max: 10000, integer: true }),
    maxUnsettledAmount: numberRule("Max unsettled amount", { min: 0, max: 1000000, twoDecimals: true }),
    active: boolRule("Active"),
    includeUnassignedProducts: boolRule("Include unassigned products"),
    allowedOrganizations: (raw) => normalizeIdList(raw, { max: MAX_ORGANIZATIONS }),
};

function normalizeName(body, partial) {
    if (partial && !has(body, "name")) {
        return null;
    }
    const name = trimmedText(body.name, SF_NAME_MAX);
    return name ? ok({ name }) : fail(`Name is required (max ${SF_NAME_MAX} characters)`);
}

function normalizeCreateOnly(body) {
    const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
    if (!SLUG_RE.test(slug)) {
        return fail("Slug must be 1-40 lowercase letters, digits or hyphens");
    }
    const prefix = typeof body.orderNumberPrefix === "string" ? body.orderNumberPrefix.trim() : "";
    if (!ORDER_PREFIX_RE.test(prefix) || prefix === "FM-") {
        return fail("Order prefix must be 2-4 capital letters followed by a hyphen, e.g. XF-");
    }
    return ok({ slug, orderNumberPrefix: prefix });
}

/** Applies every setting key present in the body (or every key with its default on create). */
function normalizeSettingFields(body, partial) {
    const value = {};
    for (const [key, rule] of Object.entries(SETTING_RULES)) {
        if (body[key] === undefined) {
            if (!partial) {
                value[key] = structuredClone(DEFAULT_SETTINGS[key]);
            }
            continue;
        }
        const result = rule(body[key]);
        if (!result.ok) {
            return result;
        }
        value[key] = result.value;
    }
    return ok(value);
}

/**
 * Storefront create/update body. On create (partial:false) name, slug and orderNumberPrefix are required.
 * On update (partial:true) only present keys are validated; slug and orderNumberPrefix are immutable.
 */
function normalizeStorefrontInput(body, { partial = false } = {}) {
    if (!isPlainObject(body)) {
        return fail("Invalid storefront");
    }
    if (partial && (has(body, "slug") || has(body, "orderNumberPrefix"))) {
        return fail("Slug and order prefix can't be changed");
    }
    const name = normalizeName(body, partial);
    if (name && !name.ok) {
        return name;
    }
    const settings = normalizeSettingFields(body, partial);
    if (!settings.ok) {
        return settings;
    }
    const value = { ...(name ? name.value : {}), ...settings.value };
    if (!partial) {
        const created = normalizeCreateOnly(body);
        if (!created.ok) {
            return created;
        }
        Object.assign(value, created.value);
    }
    return ok(value);
}

// ---------------------------------------------------------------- checkout and payment

/** Extra fields a reserve call adds on top of the checkout body. */
function normalizeReserveExtras(body) {
    if (!isPlainObject(body)) {
        return fail("Invalid reservation");
    }
    if (typeof body.idempotencyKey !== "string" || !IDEMPOTENCY_RE.test(body.idempotencyKey)) {
        return fail("Idempotency key must be 16-100 letters, digits, _ or -");
    }
    const customer = body.customer;
    if (!isPlainObject(customer) || typeof customer.id !== "string" || !HEX24.test(customer.id)) {
        return fail("Invalid customer");
    }
    const email = typeof customer.email === "string" ? customer.email.trim() : "";
    if (!email || email.length > EMAIL_MAX || !email.includes("@")) {
        return fail("Customer email is invalid");
    }
    const name = typeof customer.name === "string" ? customer.name.trim() : "";
    if (name.length > NAME_MAX) {
        return fail(`Customer name must be ${NAME_MAX} characters or fewer`);
    }
    return ok({
        idempotencyKey: body.idempotencyKey,
        customer: { id: customer.id.toLowerCase(), email, name },
    });
}

/** PayPal capture details xFlag reports to FlagMag after a capture. */
function normalizeConfirmInput(body) {
    if (!isPlainObject(body)) {
        return fail("Invalid confirmation");
    }
    if (typeof body.paypalOrderId !== "string" || !PAYPAL_ID_RE.test(body.paypalOrderId)) {
        return fail("Invalid PayPal order id");
    }
    if (typeof body.captureId !== "string" || !PAYPAL_ID_RE.test(body.captureId)) {
        return fail("Invalid capture id");
    }
    if (typeof body.capturedAmount !== "number" || !Number.isFinite(body.capturedAmount) || body.capturedAmount < 0) {
        return fail("Captured amount must be a number of 0 or more");
    }
    if (typeof body.currency !== "string" || !CURRENCY_RE.test(body.currency)) {
        return fail("Currency must be a 3-letter upper-case code");
    }
    if (body.captureStatus !== "COMPLETED" && body.captureStatus !== "PENDING") {
        return fail("Capture status must be COMPLETED or PENDING");
    }
    if (body.payerEmail !== undefined && body.payerEmail !== null && typeof body.payerEmail !== "string") {
        return fail("Payer email must be text");
    }
    return ok({
        paypalOrderId: body.paypalOrderId,
        captureId: body.captureId,
        capturedAmount: body.capturedAmount,
        currency: body.currency,
        captureStatus: body.captureStatus,
        payerEmail: typeof body.payerEmail === "string" ? body.payerEmail.slice(0, EMAIL_MAX) : "",
    });
}

function normalizeReleaseInput(body) {
    if (!isPlainObject(body) || !RELEASE_REASONS.includes(body.reason)) {
        return fail("Invalid release reason");
    }
    return ok({ reason: body.reason });
}

// ---------------------------------------------------------------- settlement

/** Settlement batch body. `now` is injectable so the future-date check is deterministic. */
function normalizeSettleInput(body, now = new Date()) {
    if (!isPlainObject(body)) {
        return fail("Invalid settlement");
    }
    const ids = normalizeIdList(body.orderIds, { min: 1, max: MAX_SETTLE_ORDERS });
    if (!ids.ok) {
        return ids;
    }
    const reference = trimmedText(body.reference, REFERENCE_MAX);
    if (!reference) {
        return fail(`Reference is required (max ${REFERENCE_MAX} characters)`);
    }
    const settledAt = typeof body.settledAt === "string" ? new Date(body.settledAt) : null;
    if (!settledAt || Number.isNaN(settledAt.getTime())) {
        return fail("Settled date is invalid");
    }
    if (settledAt.getTime() > now.getTime() + ONE_DAY_MS) {
        return fail("Settled date can't be in the future");
    }
    const note = body.note === undefined || body.note === null ? "" : body.note;
    if (typeof note !== "string" || note.trim().length > NOTE_MAX) {
        return fail(`Note must be ${NOTE_MAX} characters or fewer`);
    }
    return ok({ orderIds: ids.value, reference, settledAt, note: note.trim() });
}

// ---------------------------------------------------------------- fulfilment

/** Tracking details an admin enters on a storefront order. All fields may be empty to clear them. */
function normalizeTrackingInput(raw) {
    if (!isPlainObject(raw)) {
        return fail("Tracking must be an object");
    }
    const field = (key, max) => {
        const value = raw[key] === undefined || raw[key] === null ? "" : raw[key];
        return typeof value === "string" && value.trim().length <= max ? value.trim() : null;
    };
    const carrier = field("carrier", CARRIER_MAX);
    const number = field("number", TRACKING_NUMBER_MAX);
    const url = field("url", TRACKING_URL_MAX);
    if (carrier === null || number === null) {
        return fail(`Carrier must be ${CARRIER_MAX} characters or fewer and tracking number ${TRACKING_NUMBER_MAX} or fewer`);
    }
    if (url === null || (url && !url.startsWith("https://"))) {
        return fail(`Tracking link must start with https:// and be ${TRACKING_URL_MAX} characters or fewer`);
    }
    return ok({ carrier, number, url });
}

module.exports = {
    HEX24,
    MAX_SELECTION,
    DEFAULT_SETTINGS,
    RELEASE_REASONS,
    normalizeSelectionInput,
    normalizeStorefrontInput,
    normalizeReserveExtras,
    normalizeConfirmInput,
    normalizeReleaseInput,
    normalizeSettleInput,
    normalizeTrackingInput,
};
