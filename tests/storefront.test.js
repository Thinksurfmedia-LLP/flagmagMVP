const test = require("node:test");
const assert = require("node:assert/strict");
const { StorefrontError } = require("../src/lib/storefront/errors.js");
const apiKey = require("../src/lib/storefront/apiKey.js");
const input = require("../src/lib/storefront/input.js");
const ledger = require("../src/lib/storefront/ledger.js");
const { normalizeProductInput } = require("../src/lib/store/productInput.js");

const ID = "64b7f0c2a1b2c3d4e5f60718";
const ID2 = "64b7f0c2a1b2c3d4e5f60719";

const validCreate = () => ({ name: "XFlag Store", slug: "xflag", orderNumberPrefix: "XF-" });

// ---------------------------------------------------------------- errors

test("StorefrontError carries code, status, message and extra", () => {
    const err = new StorefrontError("store_busy", 429, "Busy", { lines: [1] });
    assert.ok(err instanceof Error);
    assert.equal(err.code, "store_busy");
    assert.equal(err.status, 429);
    assert.equal(err.message, "Busy");
    assert.deepEqual(err.extra, { lines: [1] });
    assert.deepEqual(new StorefrontError("x", 400, "m").extra, {});
});

// ---------------------------------------------------------------- apiKey

test("generated key matches the key format and hashes to its stored hash", () => {
    const { key, prefix, hash } = apiKey.generateApiKey();
    assert.match(key, apiKey.KEY_RE);
    assert.equal(key.slice(4, 12), prefix);
    assert.equal(hash, apiKey.hashApiKey(key));
    assert.match(hash, /^[a-f0-9]{64}$/);
});

test("two generated keys differ", () => {
    assert.notEqual(apiKey.generateApiKey().key, apiKey.generateApiKey().key);
});

test("parseApiKey returns key and prefix for a valid key", () => {
    const { key, prefix } = apiKey.generateApiKey();
    assert.deepEqual(apiKey.parseApiKey(key), { key, prefix });
});

test("parseApiKey rejects malformed and non-string input", () => {
    assert.equal(apiKey.parseApiKey("sfk_ABCDEF12_" + "a".repeat(43)), null);
    assert.equal(apiKey.parseApiKey("sfk_abcdef12_short"), null);
    assert.equal(apiKey.parseApiKey(undefined), null);
    assert.equal(apiKey.parseApiKey(12345), null);
});

test("hashApiKey is a stable sha256 hex digest", () => {
    assert.equal(apiKey.hashApiKey("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("keysMatch is true for equal digests and false for different ones", () => {
    const hash = apiKey.hashApiKey("one");
    assert.equal(apiKey.keysMatch(hash, apiKey.hashApiKey("one")), true);
    assert.equal(apiKey.keysMatch(hash, apiKey.hashApiKey("two")), false);
});

test("keysMatch returns false without throwing for non-hex or wrong-length input", () => {
    const hash = apiKey.hashApiKey("one");
    assert.equal(apiKey.keysMatch(hash, "zz"), false);
    assert.equal(apiKey.keysMatch("", ""), false);
    assert.equal(apiKey.keysMatch(hash, undefined), false);
    assert.equal(apiKey.keysMatch(hash.toUpperCase(), hash), false);
});

test("maskKey shows only the prefix", () => {
    assert.equal(apiKey.maskKey("0a1b2c3d"), "sfk_0a1b2c3d_\u2026");
});

test("previous key grace period is 24 hours", () => {
    assert.equal(apiKey.PREVIOUS_KEY_GRACE_MS, 24 * 60 * 60 * 1000);
});

// ---------------------------------------------------------------- selection

test("selection dedupes product ids (first wins) and lowercases them", () => {
    const r = input.normalizeSelectionInput({
        version: 3,
        items: [
            { productId: ID.toUpperCase(), sortOrder: 5, featured: true },
            { productId: ID, sortOrder: 9 },
            { productId: ID2 },
        ],
    });
    assert.equal(r.ok, true);
    assert.equal(r.value.version, 3);
    assert.deepEqual(r.value.items.map((i) => i.productId), [ID, ID2]);
    assert.deepEqual(r.value.items[0], { productId: ID, sortOrder: 5, featured: true });
});

test("selection default sortOrder is index * 10 and featured defaults to false", () => {
    const r = input.normalizeSelectionInput({ version: 0, items: [{ productId: ID }, { productId: ID2, featured: "yes" }] });
    assert.equal(r.value.items[0].sortOrder, 0);
    assert.equal(r.value.items[1].sortOrder, 10);
    assert.equal(r.value.items[1].featured, false);
});

test("selection rejects more than 500 items", () => {
    const items = Array.from({ length: 501 }, (_, i) => ({ productId: i.toString(16).padStart(24, "0") }));
    assert.equal(input.normalizeSelectionInput({ version: 0, items }).ok, false);
});

test("selection accepts exactly 500 distinct items", () => {
    const items = Array.from({ length: 500 }, (_, i) => ({ productId: i.toString(16).padStart(24, "0") }));
    const r = input.normalizeSelectionInput({ version: 1, items });
    assert.equal(r.ok, true);
    assert.equal(r.value.items.length, 500);
});

test("selection allows an empty item list", () => {
    assert.deepEqual(input.normalizeSelectionInput({ version: 2, items: [] }), { ok: true, value: { version: 2, items: [] } });
});

test("selection rejects a negative version and non-hex product ids", () => {
    assert.equal(input.normalizeSelectionInput({ version: -1, items: [] }).ok, false);
    assert.equal(input.normalizeSelectionInput({ version: 0, items: [{ productId: "nope" }] }).ok, false);
});

// ---------------------------------------------------------------- storefront settings

test("storefront create applies every default", () => {
    const r = input.normalizeStorefrontInput(validCreate());
    assert.equal(r.ok, true);
    assert.deepEqual(r.value, {
        name: "XFlag Store",
        slug: "xflag",
        orderNumberPrefix: "XF-",
        commissionPercent: 0,
        reservationMinutes: 15,
        maxActiveHolds: 200,
        readLimitPerMinute: 6000,
        writeLimitPerMinute: 600,
        maxUnsettledAmount: 2000,
        active: true,
        allowedOrganizations: [],
        includeUnassignedProducts: true,
    });
});

test("storefront create requires a name, slug and order prefix", () => {
    assert.equal(input.normalizeStorefrontInput({ slug: "xf", orderNumberPrefix: "XF-" }).ok, false);
    assert.equal(input.normalizeStorefrontInput({ name: "X", orderNumberPrefix: "XF-" }).ok, false);
    assert.equal(input.normalizeStorefrontInput({ name: "X", slug: "xf" }).ok, false);
});

test("storefront rejects the FM- prefix and malformed prefixes", () => {
    assert.equal(input.normalizeStorefrontInput({ ...validCreate(), orderNumberPrefix: "FM-" }).ok, false);
    assert.equal(input.normalizeStorefrontInput({ ...validCreate(), orderNumberPrefix: "XF" }).ok, false);
});

test("storefront slug must be lowercase kebab-case", () => {
    assert.equal(input.normalizeStorefrontInput({ ...validCreate(), slug: "Bad Slug" }).ok, false);
    assert.equal(input.normalizeStorefrontInput({ ...validCreate(), slug: "-lead" }).ok, false);
});

test("partial update validates only present keys", () => {
    const r = input.normalizeStorefrontInput({ maxActiveHolds: "50" }, { partial: true });
    assert.deepEqual(r, { ok: true, value: { maxActiveHolds: 50 } });
});

test("partial update rejects changing slug or order prefix", () => {
    const r = input.normalizeStorefrontInput({ slug: "new" }, { partial: true });
    assert.equal(r.ok, false);
    assert.equal(r.error, "Slug and order prefix can't be changed");
    assert.equal(input.normalizeStorefrontInput({ orderNumberPrefix: "AB-" }, { partial: true }).ok, false);
});

test("limit fields enforce their ranges", () => {
    assert.equal(input.normalizeStorefrontInput({ reservationMinutes: 9 }, { partial: true }).ok, false);
    assert.equal(input.normalizeStorefrontInput({ reservationMinutes: 120 }, { partial: true }).ok, true);
    assert.equal(input.normalizeStorefrontInput({ readLimitPerMinute: 59 }, { partial: true }).ok, false);
    assert.equal(input.normalizeStorefrontInput({ writeLimitPerMinute: 10001 }, { partial: true }).ok, false);
    assert.equal(input.normalizeStorefrontInput({ maxUnsettledAmount: 0 }, { partial: true }).ok, true);
});

test("commission percent allows at most two decimals", () => {
    assert.equal(input.normalizeStorefrontInput({ commissionPercent: 12.5 }, { partial: true }).ok, true);
    assert.equal(input.normalizeStorefrontInput({ commissionPercent: 12.345 }, { partial: true }).ok, false);
});

test("allowedOrganizations lowercases and dedupes 24-hex ids", () => {
    const r = input.normalizeStorefrontInput({ allowedOrganizations: [ID.toUpperCase(), ID] }, { partial: true });
    assert.deepEqual(r.value.allowedOrganizations, [ID]);
});

// ---------------------------------------------------------------- reserve, confirm, release

test("reserve extras normalize the key, customer id and email", () => {
    const r = input.normalizeReserveExtras({
        idempotencyKey: "abcdefghijklmnop",
        customer: { id: ID.toUpperCase(), email: " buyer@example.com ", name: " Pat " },
    });
    assert.deepEqual(r.value, {
        idempotencyKey: "abcdefghijklmnop",
        customer: { id: ID, email: "buyer@example.com", name: "Pat" },
    });
});

test("reserve extras reject short keys and emails without @", () => {
    assert.equal(input.normalizeReserveExtras({ idempotencyKey: "short", customer: { id: ID, email: "a@b" } }).ok, false);
    assert.equal(input.normalizeReserveExtras({ idempotencyKey: "abcdefghijklmnop", customer: { id: ID, email: "nope" } }).ok, false);
});

const confirmBody = () => ({
    paypalOrderId: "5O190127TN364715T",
    captureId: "3C679366HH908993F",
    capturedAmount: 42.5,
    currency: "USD",
    captureStatus: "COMPLETED",
    payerEmail: "payer@example.com",
});

test("confirm input accepts a well-formed capture", () => {
    assert.deepEqual(input.normalizeConfirmInput(confirmBody()).value, confirmBody());
});

test("confirm input defaults payerEmail to empty string", () => {
    const { payerEmail, ...rest } = confirmBody();
    assert.equal(input.normalizeConfirmInput(rest).value.payerEmail, "");
});

test("confirm input rejects a bad currency, status, amount or capture id", () => {
    assert.equal(input.normalizeConfirmInput({ ...confirmBody(), currency: "usd" }).ok, false);
    assert.equal(input.normalizeConfirmInput({ ...confirmBody(), captureStatus: "DECLINED" }).ok, false);
    assert.equal(input.normalizeConfirmInput({ ...confirmBody(), capturedAmount: -1 }).ok, false);
    assert.equal(input.normalizeConfirmInput({ ...confirmBody(), captureId: "bad id!" }).ok, false);
});

test("release input accepts only the known reasons", () => {
    assert.deepEqual(input.normalizeReleaseInput({ reason: "buyer_cancelled" }), { ok: true, value: { reason: "buyer_cancelled" } });
    assert.equal(input.normalizeReleaseInput({ reason: "out_of_stock" }).ok, false);
    assert.deepEqual(input.RELEASE_REASONS, ["buyer_cancelled", "payment_failed", "superseded"]);
});

// ---------------------------------------------------------------- settlement and tracking

test("settle input accepts ids, reference, past date and note", () => {
    const now = new Date("2026-12-09T00:00:00Z");
    const r = input.normalizeSettleInput({
        orderIds: [ID.toUpperCase(), ID, ID2],
        reference: " WIRE-1 ",
        settledAt: "2026-12-01T00:00:00Z",
        note: " batch note ",
    }, now);
    assert.equal(r.ok, true);
    assert.deepEqual(r.value.orderIds, [ID, ID2]);
    assert.equal(r.value.reference, "WIRE-1");
    assert.ok(r.value.settledAt instanceof Date);
    assert.equal(r.value.note, "batch note");
});

test("settle input rejects a date more than a day in the future", () => {
    const now = new Date("2026-12-09T00:00:00Z");
    const body = { orderIds: [ID], reference: "R", settledAt: "2026-12-11T00:00:01Z" };
    assert.equal(input.normalizeSettleInput(body, now).ok, false);
    assert.equal(input.normalizeSettleInput({ ...body, settledAt: "2026-12-10T00:00:00Z" }, now).ok, true);
});

test("settle input rejects an empty order list and an invalid date", () => {
    const now = new Date("2026-12-09T00:00:00Z");
    assert.equal(input.normalizeSettleInput({ orderIds: [], reference: "R", settledAt: "2026-12-01" }, now).ok, false);
    assert.equal(input.normalizeSettleInput({ orderIds: [ID], reference: "R", settledAt: "not a date" }, now).ok, false);
});

test("tracking accepts an https link and trims fields", () => {
    const r = input.normalizeTrackingInput({ carrier: " UPS ", number: "1Z999", url: "https://ups.example/track" });
    assert.deepEqual(r.value, { carrier: "UPS", number: "1Z999", url: "https://ups.example/track" });
});

test("tracking rejects a non-https link and allows empty fields", () => {
    assert.equal(input.normalizeTrackingInput({ carrier: "", number: "", url: "http://insecure.example" }).ok, false);
    assert.deepEqual(input.normalizeTrackingInput({}).value, { carrier: "", number: "", url: "" });
});

// ---------------------------------------------------------------- ledger

test("amountOwed takes no commission at 0 percent", () => {
    assert.equal(ledger.amountOwed(50.25, 0), 50.25);
    assert.equal(ledger.amountOwed(50.25, undefined), 50.25);
});

test("amountOwed deducts the commission rounded to cents", () => {
    assert.equal(ledger.amountOwed(100, 12.5), 87.5);
    assert.equal(ledger.amountOwed(10, 33.33), 6.67);
});

test("totalsFromGroups fills missing statuses with zero", () => {
    const totals = ledger.totalsFromGroups([{ _id: "settled", count: 2, amount: 80.005 }], { refunds: 1 });
    assert.deepEqual(totals.unsettled, { count: 0, amount: 0 });
    assert.deepEqual(totals.void, { count: 0, amount: 0 });
    assert.deepEqual(totals.settled, { count: 2, amount: 80.01 });
    assert.equal(totals.refunds, 1);
    assert.equal(totals.cancelledAfterSettlement, 0);
});

test("isCancelledAfterSettlement only matches cancelled orders that were settled", () => {
    assert.equal(ledger.isCancelledAfterSettlement({ status: "cancelled", settlement: { status: "settled" } }), true);
    assert.equal(ledger.isCancelledAfterSettlement({ status: "cancelled", settlement: { status: "void" } }), false);
    assert.equal(ledger.isCancelledAfterSettlement({ status: "paid", settlement: { status: "settled" } }), false);
});

// ---------------------------------------------------------------- productInput organization

test("productInput leaves organization out when the key is absent", () => {
    const r = normalizeProductInput(productBody());
    assert.equal(r.ok, true);
    assert.equal(Object.hasOwn(r.value, "organization"), false);
});

test("productInput maps an empty organization to null", () => {
    assert.equal(normalizeProductInput({ ...productBody(), organization: "" }).value.organization, null);
    assert.equal(normalizeProductInput({ ...productBody(), organization: null }).value.organization, null);
});

test("productInput keeps a valid organization id lowercased", () => {
    assert.equal(normalizeProductInput({ ...productBody(), organization: ID.toUpperCase() }).value.organization, ID);
});

test("productInput rejects an invalid organization", () => {
    const r = normalizeProductInput({ ...productBody(), organization: "not-an-id" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "Invalid organization");
});

function productBody() {
    return {
        name: "Tee",
        category: ID,
        images: ["/api/uploads/tee.jpg"],
        price: 20,
        variants: [{ size: "M", color: "Red", stock: 3 }],
    };
}
