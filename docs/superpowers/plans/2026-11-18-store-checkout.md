# Store Phase 2A — Cart, Checkout, Orders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shoppers can fill a cart, check out while logged in (shipping to an address, or pickup in a chosen US state and city), pay with PayPal, and get emails. Admins configure shipping, tax, gift wrap and coupons, and move orders through fulfilment.

**Architecture:**
- **Pure CommonJS modules** in `src/lib/store/` hold every money, rule and validation decision, and are unit-tested with `node --test`.
- **Thin Next.js route handlers** load data with Mongoose, call those modules, and persist the results.
- **Pricing is server-side only.** The browser cart stores `{productId, variantId, qty}`, and every total comes from a server quote.

**Tech Stack:** Next.js 16 App Router (JavaScript), Mongoose 9, PayPal Orders v2 (`src/lib/paypal.js`), nodemailer (`src/lib/mailer.js`), and the `zipcodes` npm package (BSD licence) for US city and ZIP data.

**Spec:** `docs/superpowers/specs/2026-11-18-store-checkout-reviews-design.md` (sections 0–8). Also read `docs/superpowers/specs/2026-11-17-store-design.md` for the template-fidelity rules.

## Global Constraints

- **Templates are binding.** Nothing in `new/cart.html` or `new/checkout.html` may be dropped. An element without data stays visible: static, or inert with a "coming soon" style note. Added elements (Discount line, Gift wrap line, Sold-out text) are allowed.
- **Pure modules:**
  - live in `src/lib/store/*.js`;
  - are CommonJS (`module.exports`);
  - use relative requires or npm packages only (no `@/` alias);
  - have tests in `tests/<name>.test.js` using `node:test` and `node:assert/strict`;
  - run with `npm test`.
- **Money:** computed in integer cents inside the pure modules (`toCents`, `fromCents`). Stored and returned as dollars with two decimals. Rounding is half-up on cents.
- **API envelope:** `{ success, data, error }`, via `ok`, `fail`, `created`, `readJson` and `handleError` from `src/lib/store/apiResponse.js`. A 500 never exposes the error message.
- **Auth:**
  - Logged-in routes use `requireAuth()`; admin routes use `requireSiteAdmin()` (both in `src/lib/apiAuth.js`).
  - The login URL is `/login?redirect=<path>`, because `src/components/LoginForm.js` reads `redirect` (the spec says `next`; `redirect` is what exists).
- **Server-only modules:** `src/lib/store/*.js` files that import Mongoose models use ESM `import` and are never imported by client components.
- **Default shipping methods** (used when settings hold none):
  - "Pickup at ground": type `pickup`, $0.
  - "Standard": type `ship`, $10, 3–6 business days.
  - "Express 3-Day": type `ship`, $20, 3–3 business days.
- **Settings defaults:** gift wrap `{ enabled: true, price: 5 }`. Tax rates are 0–20%, two decimals, keyed by USPS code for the 50 states + DC (blank or missing = 0).
- **Store timezone:** `America/New_York`. Business days are Mon–Fri. Holidays are ignored.
- **Cart:** localStorage key `flagmag.cart.v1`, change event `cart:change`, max 50 lines, qty 1–99.
- **Coupon codes:** uppercase, `^[A-Z0-9-]{3,30}$`.
- **Order numbers:** `FM-` followed by a 6-digit zero-padded counter (`FM-000123`).
- **Rate limits:** checkout create is 10 per user per 10 minutes. Pending-order reuse window: 30 minutes for the same `cartHash`.
- **Order emails:** admin inbox is `process.env.DEMO_REQUEST_NOTIFY_EMAIL || process.env.GMAIL_USER`. Email failure is logged (`console.error`) and never fails the request.
- **Admin orders list:** page size 25; `pending_payment` hidden by default.
- **Repo rules:**
  - No `console.log` in `src/` (CLI scripts are exempt).
  - No `Co-Authored-By` trailer in commits.
  - Never stage `public/assets/images/uploads/1794917604607-0rtbse.jpg`, `public/assets/images/uploads/1794917902221-gzmygg.jpg` or `scripts/legacy/recovery/files/`.
- **Data:** never write to the database in `.env` (remote Atlas). Manual testing uses local mongod `mongodb://127.0.0.1:27017/flagmag_store_dev` and the PayPal **sandbox**.

## Review Focus

1. **A cart line whose product was archived, or whose variant was deleted.** The quote returns that line with an error; checkout is refused (400) until it is removed; the cart page shows it with a remove button. *Pinned in Task 7.*
2. **PayPal approve fired twice (double click or retry).** The second capture returns the paid order unchanged: no second stock decrement, no second email. *Pinned in Task 10 via `captureDecision`.*
3. **A fixed coupon larger than the subtotal.** The discount is capped at the subtotal; tax base and total never go negative. *Pinned in Task 2.*
4. **ZIP codes:**
   - A leading-zero ZIP ("02108") stays a string and matches MA.
   - A ZIP+4 ("02108-1234") is accepted.
   - A ZIP from another state is rejected with "ZIP code doesn't match the state".

   *Pinned in Task 4.*
5. **An admin saves a product while a sale changed its stock.** The PUT returns 409 and the sale's decrement survives. *Pinned in Task 1.*

---

### Task 1: Product save fixes and the sold-out policy

**Files:**
- Create: `src/lib/store/variantMerge.js`, `tests/storeVariantMerge.test.js`
- Modify:
  - `src/lib/store/productInput.js` (`normalizeVariant`, `normalizeVariants`, `normalizeProductInput`);
  - `src/models/Product.js`;
  - `src/app/api/store/products/[id]/route.js` (PUT);
  - `src/components/store/admin/ProductForm.js`;
  - `src/components/store/admin/VariantsEditor.js`.
- Test: `tests/storeVariantMerge.test.js`, plus additions to the existing productInput test file (`tests/storeProductInput.test.js`, or whichever file covers `normalizeProductInput`).

**Interfaces:**
- **Produces:**
  - `normalizeVariant` keeps `_id` (24-hex string or `""`) and `stockOriginal` (integer or `null`) on each variant value.
  - `normalizeProductInput(body, { isUpdate = false } = {})`: when `isUpdate` and `body.status` is missing or `""`, the returned value has **no** `status` key. It also returns `soldOutPolicy` (`"stop" | "backorder"`, default `"stop"`).
  - `mergeVariants(existing, incoming)` returns `{ ok: true, value: Variant[] } | { ok: false, status: 409, error: string }`.
  - The Product schema has `soldOutPolicy: { type: String, enum: ["stop","backorder"], default: "stop" }`.

- [ ] **Step 1: Write failing tests.**

```js
// tests/storeVariantMerge.test.js
const { mergeVariants } = require("../src/lib/store/variantMerge.js");
const A = "a".repeat(24), B = "b".repeat(24);
const existing = [{ _id: A, sku: "S", size: "S", color: "", colorHex: "", stock: 7 }];

test("keeps _id and current stock when admin did not touch stock", () => {
  const r = mergeVariants(existing, [{ _id: A, sku: "S2", size: "S", color: "", colorHex: "", stock: 9, stockOriginal: 9 }]);
  // stock edited 9 -> 9 means untouched; current DB stock (7) wins
  assert.equal(r.ok, true); assert.equal(r.value[0]._id, A); assert.equal(r.value[0].stock, 7); assert.equal(r.value[0].sku, "S2");
});
test("applies admin stock edit when DB stock still equals stockOriginal", () => {
  const r = mergeVariants(existing, [{ _id: A, sku: "S", size: "S", color: "", colorHex: "", stock: 20, stockOriginal: 7 }]);
  assert.equal(r.value[0].stock, 20);
});
test("409 when admin edited stock but DB stock moved since the form loaded", () => {
  const r = mergeVariants(existing, [{ _id: A, sku: "S", size: "S", color: "", colorHex: "", stock: 20, stockOriginal: 9 }]);
  assert.deepEqual(r, { ok: false, status: 409, error: "Stock changed since you opened this product — reload" });
});
test("variant without matching _id is new; omitted variants are dropped", () => {
  const r = mergeVariants(existing, [{ _id: "", sku: "M", size: "M", color: "", colorHex: "", stock: 3, stockOriginal: null }]);
  assert.equal(r.value.length, 1); assert.equal(r.value[0]._id, undefined); assert.equal(r.value[0].stock, 3);
});
```

  Also add productInput tests:
  - `normalizeProductInput({...valid, status: undefined}, { isUpdate: true }).value` has no `status` key.
  - Without `isUpdate` it still defaults to `"draft"`.
  - Variants `[{size:"",color:""},{size:"M",color:""}]` fail with `"A product without options can't be mixed with sized or coloured variants"`.
  - `soldOutPolicy: "nope"` fails with `"Invalid sold-out setting"`.
  - The default is `"stop"`.

- [ ] **Step 2:** Run `npm test`. Expected: the new tests FAIL (module not found / assertion).
- [ ] **Step 3: Implement.**
  - `mergeVariants` in `variantMerge.js`:
    - match incoming to existing by `_id`;
    - a matched variant takes every incoming field except stock;
    - stock rule: if `incoming.stock === incoming.stockOriginal`, keep `existing.stock`; else if `existing.stock === incoming.stockOriginal`, use `incoming.stock`; else return 409;
    - an unmatched variant takes `incoming.stock` and has no `_id`;
    - strip `stockOriginal` from the output.
  - `productInput.js`: the no-option mixing rule, `soldOutPolicy`, the `isUpdate` option, and passthrough of `_id` / `stockOriginal`.
- [ ] **Step 4: Wire the PUT route.**
  - Load `existing` with `name variants`.
  - Call `normalizeProductInput(body, { isUpdate: true })`, then `mergeVariants(existing.variants.map(serialize-ish plain objects with string _id), input.value.variants)`.
  - A 409 goes through `fail(error, 409)`.
  - Use `$set` with the merged variants.
  - Wrap the stock check plus write in a single `findOneAndUpdate` filtered on `_id` and `updatedAt: existing.updatedAt`. A null result also returns the same 409, which closes the race between read and write.
- [ ] **Step 5: Update the form.**
  - `VariantsEditor` keeps each loaded variant's `_id` and sends `stockOriginal` = the stock value at load time (`null` for new rows).
  - `ProductForm` adds a "When sold out" select: "Stop selling" = `stop`, "Allow back-order" = `backorder`.
  - On a 409 the form shows the API error text.
- [ ] **Step 6:** Run `npm test`. Expected: all pass. Run `npx eslint src/lib/store src/app/api/store src/components/store --max-warnings=999`. Expected: 0 errors.
- [ ] **Step 7: Commit.** `git commit -m "fix: keep variant ids and live stock on product save; add sold-out policy"`

### Task 2: Pricing engine and coupon rules

**Files:**
- Create: `src/lib/store/money.js`, `src/lib/store/orderPricing.js`, `src/lib/store/couponRules.js`
- Test: `tests/storeOrderPricing.test.js`, `tests/storeCouponRules.test.js`

**Interfaces:**
- **Produces:**
  - `money.js`: `toCents(dollars: number): number` (half-up) and `fromCents(cents: number): number`.
  - `orderPricing.js`:
    - `priceOrder({ lines: [{unitPrice, qty}], coupon: {type:"percent"|"fixed", value} | null, shippingPrice: number, giftWrapPrice: number, taxRatePercent: number })` returns `{ subtotal, discount, giftWrap, shipping, taxBase, tax, total }`, all in dollars.
    - `cartHash(items: [{productId, variantId, qty}], extras: object): string`: a stable sha1 hex of the sorted items plus JSON of the extras. Uses `require("crypto")`.
  - `couponRules.js`:
    - `normalizeCode(raw): string` (trim + uppercase);
    - `checkCoupon(coupon | null, { subtotal, now: Date })` returns `{ ok: true } | { ok: false, reason }`, where reason is one of `not_found | inactive | not_started | expired | min_subtotal | used_up`;
    - `couponMessage(reason, coupon)` returns the user copy;
    - `normalizeCouponInput(body)` returns `{ok, value|error}` for the admin form.

- [ ] **Step 1: Write failing tests.**

```js
// tests/storeOrderPricing.test.js
const { priceOrder } = require("../src/lib/store/orderPricing.js");
const base = { coupon: null, shippingPrice: 10, giftWrapPrice: 0, taxRatePercent: 0 };
test("sums lines", () => assert.equal(priceOrder({ ...base, lines: [{ unitPrice: 19.99, qty: 3 }] }).subtotal, 59.97));
test("percent coupon rounds half-up on cents", () =>
  assert.equal(priceOrder({ ...base, lines: [{ unitPrice: 10.05, qty: 1 }], coupon: { type: "percent", value: 50 } }).discount, 5.03));
test("fixed coupon capped at subtotal; totals never negative", () => {
  const r = priceOrder({ ...base, lines: [{ unitPrice: 8, qty: 1 }], coupon: { type: "fixed", value: 25 }, taxRatePercent: 7 });
  assert.equal(r.discount, 8); assert.equal(r.taxBase, 0); assert.equal(r.tax, 0); assert.equal(r.total, 10);
});
test("tax on items after discount plus gift wrap, not shipping", () => {
  const r = priceOrder({ lines: [{ unitPrice: 19.99, qty: 1 }], coupon: null, shippingPrice: 20, giftWrapPrice: 5, taxRatePercent: 7.25 });
  assert.equal(r.taxBase, 24.99); assert.equal(r.tax, 1.81); assert.equal(r.total, 46.80);
});
```

```js
// tests/storeCouponRules.test.js
const { checkCoupon, couponMessage, normalizeCode, normalizeCouponInput } = require("../src/lib/store/couponRules.js");
const now = new Date("2026-11-18T12:00:00Z");
const c = { code: "SAVE10", type: "percent", value: 10, minSubtotal: 50, startsAt: null, endsAt: null, maxUses: 2, usedCount: 0, active: true };
test("null coupon -> not_found", () => assert.deepEqual(checkCoupon(null, { subtotal: 99, now }), { ok: false, reason: "not_found" }));
test("inactive", () => assert.equal(checkCoupon({ ...c, active: false }, { subtotal: 99, now }).reason, "inactive"));
test("not started / expired", () => {
  assert.equal(checkCoupon({ ...c, startsAt: new Date("2026-12-01") }, { subtotal: 99, now }).reason, "not_started");
  assert.equal(checkCoupon({ ...c, endsAt: new Date("2026-11-01") }, { subtotal: 99, now }).reason, "expired");
});
test("min subtotal message names the amount", () => {
  assert.equal(checkCoupon(c, { subtotal: 49.99, now }).reason, "min_subtotal");
  assert.equal(couponMessage("min_subtotal", c), "This coupon needs a $50.00 subtotal");
});
test("used up", () => assert.equal(checkCoupon({ ...c, usedCount: 2 }, { subtotal: 99, now }).reason, "used_up"));
test("valid", () => assert.deepEqual(checkCoupon(c, { subtotal: 50, now }), { ok: true }));
test("normalizeCode uppercases and trims", () => assert.equal(normalizeCode("  save-10 "), "SAVE-10"));
test("admin input rejects bad code, percent >100, fixed <=0, endsAt before startsAt", () => {
  assert.equal(normalizeCouponInput({ code: "a!", type: "percent", value: 10 }).ok, false);
  assert.equal(normalizeCouponInput({ code: "OK1", type: "percent", value: 101 }).ok, false);
  assert.equal(normalizeCouponInput({ code: "OK1", type: "fixed", value: 0 }).ok, false);
  assert.equal(normalizeCouponInput({ code: "OK1", type: "fixed", value: 5, startsAt: "2026-12-02", endsAt: "2026-12-01" }).ok, false);
});
```

  **Messages** (exact copy for `couponMessage`):

  | Reason | Message |
  |---|---|
  | `not_found` | "Coupon code not found" |
  | `inactive` | "This coupon is no longer active" |
  | `not_started` | "This coupon isn't active yet" |
  | `expired` | "This coupon has expired" |
  | `min_subtotal` | "This coupon needs a $X.XX subtotal" |
  | `used_up` | "This coupon has been fully used" |

  **`normalizeCouponInput` returns** `{ code, type, value, minSubtotal (>=0, default 0), startsAt: Date|null, endsAt: Date|null, maxUses: positive int|null, active: boolean (default true) }`.

- [ ] **Step 2:** Run `npm test`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement the three modules. All arithmetic goes through `toCents`. Tax = `Math.round(taxBaseCents * rate / 100)` computed on cents, with half-up for positive numbers.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: store order pricing and coupon rules"`

### Task 3: Shipping dates, stock policy, order status rules

**Files:**
- Create: `src/lib/store/shippingDates.js`, `src/lib/store/stockPolicy.js`, `src/lib/store/orderStatus.js`
- Test: `tests/storeShippingDates.test.js`, `tests/storeStockPolicy.test.js`, `tests/storeOrderStatus.test.js`

**Interfaces:**
- **`shippingDates.js`:**
  - `addBusinessDays(ymd: "YYYY-MM-DD", n: number): "YYYY-MM-DD"`.
  - `todayInStore(now: Date): "YYYY-MM-DD"`, using `Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" })`.
  - `arrivalLabel(method: {type, minDays, maxDays}, now: Date): string`:
    - pickup methods give `"Pickup details will be emailed"`;
    - when min equals max, `"Arrives Thu, 2/19"`;
    - otherwise `"Arrives Fri, 2/20 – Tue, 2/24"` (en dash with spaces);
    - weekday short, month/day without padding.
- **`stockPolicy.js`:**
  - `lineAvailability({ stock, policy, qty })` returns `{ ok: true, backorderQty } | { ok: false, error }`.
  - `variantStockLine({ stock, policy })` returns `"In stock" | "Only N left" | "Sold out" | "Back-order — ships when restocked"`, using `LOW_STOCK_THRESHOLD` from `pricing.js`.
  - `isSelectable({ stock, policy }): boolean`.
- **`orderStatus.js`:**
  - `ORDER_STATUSES`;
  - `nextStatuses(order: {status, fulfillment:{type}}): string[]`;
  - `canTransition(order, to): boolean`;
  - `STATUS_LABELS` (for example `ready_for_pickup` → "Ready for pickup").

- [ ] **Step 1: Write failing tests.**

```js
// shippingDates
test("skips weekend", () => assert.equal(addBusinessDays("2026-11-20", 1), "2026-11-23")); // Fri -> Mon
test("store day uses New York time", () => assert.equal(todayInStore(new Date("2026-11-19T03:00:00Z")), "2026-11-18"));
test("range label", () => assert.equal(arrivalLabel({ type: "ship", minDays: 3, maxDays: 6 }, new Date("2026-11-18T15:00:00Z")), "Arrives Mon, 11/23 – Thu, 11/26"));
test("single-day label", () => assert.equal(arrivalLabel({ type: "ship", minDays: 3, maxDays: 3 }, new Date("2026-11-18T15:00:00Z")), "Arrives Mon, 11/23"));
test("pickup label", () => assert.equal(arrivalLabel({ type: "pickup", minDays: 0, maxDays: 0 }, new Date()), "Pickup details will be emailed"));
// stockPolicy
test("stop: qty over stock refused", () => assert.deepEqual(lineAvailability({ stock: 2, policy: "stop", qty: 3 }), { ok: false, error: "Only 2 left" }));
test("stop: zero stock", () => assert.deepEqual(lineAvailability({ stock: 0, policy: "stop", qty: 1 }), { ok: false, error: "Sold out" }));
test("backorder: shortfall recorded", () => assert.deepEqual(lineAvailability({ stock: 1, policy: "backorder", qty: 3 }), { ok: true, backorderQty: 2 }));
test("labels", () => {
  assert.equal(variantStockLine({ stock: 0, policy: "backorder" }), "Back-order — ships when restocked");
  assert.equal(variantStockLine({ stock: 0, policy: "stop" }), "Sold out");
  assert.equal(variantStockLine({ stock: 3, policy: "stop" }), "Only 3 left");
  assert.equal(isSelectable({ stock: 0, policy: "backorder" }), true);
});
// orderStatus
test("ship order path", () => {
  const o = { status: "processing", fulfillment: { type: "ship" } };
  assert.deepEqual(nextStatuses(o), ["shipped", "cancelled"]);
  assert.equal(canTransition(o, "ready_for_pickup"), false);
});
test("pickup order path", () => assert.deepEqual(nextStatuses({ status: "processing", fulfillment: { type: "pickup" } }), ["ready_for_pickup", "cancelled"]));
test("terminal + pending", () => {
  assert.deepEqual(nextStatuses({ status: "completed", fulfillment: { type: "ship" } }), []);
  assert.deepEqual(nextStatuses({ status: "pending_payment", fulfillment: { type: "ship" } }), []);
  assert.deepEqual(nextStatuses({ status: "paid", fulfillment: { type: "ship" } }), ["processing", "cancelled"]);
});
```

- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. Date math works on UTC-noon `Date` objects built from the `ymd` string, to avoid DST drift.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: store shipping dates, stock policy and order status rules"`

### Task 4: US states, cities and ZIP validation

**Files:**
- Modify: `package.json` / `package-lock.json` (`npm install zipcodes@8.0.0 --save-exact`)
- Create:
  - `src/lib/store/usGeo.js`;
  - `src/app/api/store/us-cities/route.js`;
  - `tests/storeUsGeo.test.js`.

**Interfaces:**
- **Produces:**
  - `US_STATES: [{ code: "AL", name: "Alabama" }, …]`: the 50 states + DC, 51 entries sorted by name.
  - `isUsState(code): boolean`.
  - `citiesForState(code): string[]`: unique and sorted, using title-case names as returned by `zipcodes`.
  - `normalizeZip(raw): string | null`: accepts `12345` or `12345-6789` and returns the 5-digit string.
  - `zipMatchesState(zip5, code): boolean`.
  - `GET /api/store/us-cities?state=XX` returns `ok({ state, cities })` with the header `Cache-Control: public, max-age=86400`. An unknown state returns `fail("Unknown state", 400)`.

- [ ] **Step 1:** `npm install zipcodes@8.0.0 --save-exact`. Then run `node -e "const z=require('zipcodes');console.log(z.lookup('02108'), typeof z.lookupByState)"`. Note whether `lookupByState` exists; if not, iterate `Object.values(z.codes)`.
- [ ] **Step 2: Write failing tests.**

```js
test("51 entries incl. DC", () => { assert.equal(US_STATES.length, 51); assert.ok(isUsState("DC")); assert.ok(!isUsState("PR")); });
test("cities for MA include Boston, sorted, unique", () => {
  const c = citiesForState("MA"); assert.ok(c.includes("Boston")); assert.deepEqual(c, [...new Set(c)].sort((a, b) => a.localeCompare(b)));
});
test("zip normalize keeps leading zero and accepts ZIP+4", () => {
  assert.equal(normalizeZip("02108"), "02108"); assert.equal(normalizeZip("02108-1234"), "02108");
  assert.equal(normalizeZip("2108"), null); assert.equal(normalizeZip("abcde"), null);
});
test("zip/state match", () => { assert.equal(zipMatchesState("02108", "MA"), true); assert.equal(zipMatchesState("02108", "NY"), false); });
test("unknown state gives empty city list", () => assert.deepEqual(citiesForState("XX"), []));
```

- [ ] **Step 3:** Run `npm test`. Expected: FAIL.
- [ ] **Step 4:** Implement `usGeo.js`, memoising the per-state city lists in a module-level `Map`. Then add the route (public, no auth).
- [ ] **Step 5:** Run `npm test`. Expected: PASS.
- [ ] **Step 6: Commit.** `git commit -m "feat: US state/city lists and ZIP validation for checkout"`

### Task 5: Store settings — shipping methods, tax by state, gift wrap

**Files:**
- Modify:
  - `src/models/StoreSettings.js`;
  - `src/lib/store/settingsInput.js`;
  - `src/lib/store/settings.js`;
  - `src/app/admin/store/settings/page.js`.
- Test: extend the existing settings-input test file (`tests/storeSettingsInput.test.js`).

**Interfaces:**
- **Consumes:** `US_STATES` and `isUsState` (Task 4).
- **Produces:**
  - Schema fields:
    - `shippingMethods: [{ name, type: enum ship|pickup, price, minDays, maxDays, active, sortOrder }]` (subdocs keep `_id`);
    - `taxRates: { type: Map, of: Number }`;
    - `giftWrap: { enabled: Boolean, price: Number }`.
  - `normalizeSettingsInput(body)` additionally validates and returns:
    - `shippingMethods` (only when `body.shippingMethods !== undefined`);
    - `taxRates` (only when present);
    - `giftWrap` (only when present).

    Omitted keys are left out of `value`, so a partial save can't wipe the other sections.
  - `getStoreSettings()` returns, besides the existing fields:
    - `shippingMethods` (the defaults from Global Constraints when stored is empty; each has a string `_id`, and defaults use fixed ids `"default-pickup"`, `"default-standard"` and `"default-express"`);
    - `taxRates` (plain object);
    - `giftWrap`.
  - `DEFAULT_SHIPPING_METHODS` is exported from `settingsInput.js`.

- [ ] **Step 1: Write failing tests**, covering:
  - a method name 1–60 chars, price 0–1000, `minDays <= maxDays`, both integers 0–60;
  - more than one active pickup fails with "Only one pickup method can be active";
  - more than 10 methods fails;
  - a tax rate of 20.5 fails with "Tax rate for California must be between 0 and 20";
  - an unknown key "ZZ" fails;
  - "7.255" is rounded to 7.26;
  - an empty string is treated as 0 and omitted;
  - gift-wrap price 0–100;
  - `normalizeSettingsInput({ refundPolicy: "x" }).value` has no `shippingMethods` key.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** the validators, schema fields and `pick()` defaults. Change `saveStoreSettings` to `$set` only the keys present.
- [ ] **Step 4: Admin page.** Add three sections to `/admin/store/settings`, each saving through the existing PUT:
  - **Shipping methods:** a table with add/remove rows and the fields name, type, price, min/max days and active.
  - **Tax by state:** 51 numeric inputs in a responsive grid, labelled with state names.
  - **Gift wrap:** an enabled checkbox and a price.
- [ ] **Step 5:** Run `npm test` and eslint. Expected: pass / 0 errors.
- [ ] **Step 6: Commit.** `git commit -m "feat: admin shipping methods, state tax rates and gift wrap settings"`

### Task 6: Coupons — model, admin API, admin screen

**Files:**
- Create:
  - `src/models/Coupon.js`;
  - `src/app/api/store/coupons/route.js` (GET list, POST create);
  - `src/app/api/store/coupons/[id]/route.js` (GET, PUT, DELETE = set `active:false`);
  - `src/app/admin/store/coupons/page.js`.
- Modify: `src/components/AdminLayout.js` (Store section gets `{ label: "Coupons", href: "/admin/store/coupons", icon: "fa-solid fa-ticket", perm: "admin_only" }`).

**Interfaces:**
- **Consumes:** `normalizeCouponInput` and `normalizeCode` (Task 2).
- **Produces:**
  - Coupon schema: `{ code: unique uppercase, type, value, minSubtotal, startsAt, endsAt, maxUses, usedCount: default 0, active, timestamps }`.
  - Server helper `findCouponByCode(code)` in a new `src/lib/store/coupons.js` (ESM, server-only). It returns the lean doc or null.

- [ ] **Step 1: Implement** the model, routes (all `requireSiteAdmin`; a duplicate code gives 409 "A coupon with this code already exists") and helper.
- [ ] **Step 2: Admin page.** List with the columns code, type/value, min subtotal, dates, uses (`usedCount/maxUses` or `usedCount/∞`) and active. Add an inline create/edit form and a Deactivate button.
- [ ] **Step 3: Check manually** against the local DB: create, edit, duplicate (409) and deactivate. Run eslint (0 errors).
- [ ] **Step 4: Commit.** `git commit -m "feat: admin coupons"`

### Task 7: Cart library and the server quote

**Files:**
- Create:
  - `src/lib/store/cart.js` (pure, browser-safe);
  - `src/lib/store/quote.js` (pure);
  - `src/lib/store/quoteLoader.js` (ESM, server: loads products, coupon and settings, then calls `buildQuote`);
  - `src/app/api/store/cart/quote/route.js`;
  - `tests/storeCart.test.js`;
  - `tests/storeQuote.test.js`.

**Interfaces:**
- **Consumes:** `priceOrder` (Task 2), `checkCoupon` / `couponMessage` / `normalizeCode` (Task 2), `lineAvailability` (Task 3), and `getStoreSettings` (Task 5).
- **Produces:**
  - **`cart.js`:**
    - `STORAGE_KEY = "flagmag.cart.v1"`, `CHANGE_EVENT = "cart:change"`, `MAX_LINES = 50`, `MAX_QTY = 99`;
    - `addLine(cart, { productId, variantId, qty })`: merges the same variant and clamps qty to 99;
    - `setQty(cart, variantId, qty)`;
    - `removeLine(cart, variantId)`;
    - `setCoupon(cart, code)`;
    - `parseStored(raw)`: invalid input becomes `{ items: [], couponCode: "" }`;
    - `readCart()` / `writeCart(cart)` (dispatch `CHANGE_EVENT`);
    - `lineCount(cart)`.
  - **`quote.js` `buildQuote({ items, couponCode, products, coupon, settings, shippingMethodId, taxState, giftWrap, now })`** returns:

    ```
    {
      lines: [{ productId, variantId, name, slug, image, subtitle, size, color, sku,
                unitPrice, qty, backorderQty, error }],
      hasErrors,
      coupon: { code, ok, message, type, value } | null,
      shippingMethod: method | null,
      totals,
      taxRatePercent
    }
    ```

    - A line error is one of:
      - "This item is no longer available" (product missing or not active);
      - "This option is no longer available" (variant missing);
      - the `lineAvailability` error.
    - Lines with errors are excluded from the totals.
    - An invalid coupon is reported with `ok:false` and its message, and contributes no discount.
    - With no `shippingMethodId` (the cart page), `shippingMethod` is null, shipping is 0 and `methodError` is absent.
    - With an unknown or inactive id, `shippingMethod` is null, shipping is 0 and `methodError` is `"Choose a shipping method"`. `hasErrors` covers line errors only.
    - With no `taxState`, tax is 0.
  - **`POST /api/store/cart/quote`** (public). Body: `{ items, couponCode?, shippingMethodId?, taxState?, giftWrap? }`. Returns `ok(quote)`.
    - Input guard: `items` must be an array of 1–50 entries, each with 24-hex ids and an integer qty of 1–99. Otherwise 400 "Invalid cart".

- [ ] **Step 1: Write failing tests**, covering:
  - `cart.js`: merge, clamp, 50-line cap (the 51st add is ignored), and `parseStored` against garbage, a wrong shape and valid input.
  - `buildQuote`:
    - an archived product gives the line error "This item is no longer available" and `hasErrors` (Review Focus 1);
    - a deleted variant gives "This option is no longer available";
    - stop policy over stock gives "Only 2 left";
    - back-order gives `backorderQty`;
    - a bad coupon gives `coupon.ok=false` with discount 0;
    - a valid coupon plus pickup method plus `taxState` "CA" at 7.25 gives the expected totals;
    - unit prices come from `products`, never from `items`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement `cart.js`, `quote.js`, `quoteLoader.js` (one `Product.find({_id:{$in}})` query, `findCouponByCode`, `getStoreSettings`) and the route.
- [ ] **Step 4:** Run `npm test`. Expected: PASS. Run eslint (0 errors).
- [ ] **Step 5: Commit.** `git commit -m "feat: cart storage and server-side cart quote"`

### Task 8: Product page and cards — real add to cart, sold-out display, cart link

**Files:**
- Create:
  - `src/components/store/CartLink.js` ("My Cart (N)", styled like `WishlistLink`, links to `/cart`, listens to `cart:change`);
  - `src/components/store/AddedToast.js`.

    The existing wishlist toast can be generalised instead: one toast component taking `{ message, href, linkText }`. If you generalise, update the wishlist usage and keep its copy ("Saved to wishlist · View").
- Modify:
  - `src/components/store/ProductOptions.js`;
  - `src/components/store/ProductDetailView.js`;
  - `src/components/store/ProductCard.js`;
  - `src/components/store/ActivityCarousel.js` (place `CartLink` beside `WishlistLink`).

**Interfaces:**
- **Consumes:** `addLine`, `readCart` and `writeCart` (Task 7); `variantStockLine` and `isSelectable` (Task 3); `product.soldOutPolicy`.
- **Behaviour (spec §1, §6):**
  - The template's "Add to Bag" button becomes active once a variant is resolved and `isSelectable`. Clicking it adds `{productId, variantId, qty}` and shows "Added to cart · View cart" linking to `/cart`.
  - With no size chosen on a sized product, the button stays disabled and keeps its current hint copy.
  - The stock line uses `variantStockLine`.
  - The qty max is 99 under back-order, and `min(stock, 99)` under stop.
  - Under stop, colour and size radios for stock-0 variants stay disabled (current behaviour). Under back-order they are enabled.
  - The Ship / Pick Up choice is saved to the cart as `cart.preferredFulfilment` (`"ship" | "pickup" | ""`), via a new `setPreferredFulfilment(cart, value)` added to `cart.js` with a test. Checkout preselects the first method of that type.
  - `ProductCard`: a product with exactly one variant that is selectable becomes a button that adds and shows the toast. Otherwise it keeps the link to `/store/<slug>?qty=N`.
  - `CartLink` shows beside the wishlist heart on the product page and beside "My Wishlist" on `/store`.

- [ ] **Step 1: Add tests** in `tests/storeCart.test.js` for `setPreferredFulfilment` (it accepts only `ship`, `pickup` or `""`). Run `npm test`. Expected: FAIL, then implement it, then PASS.
- [ ] **Step 2: Implement** the component changes.
- [ ] **Step 3: Check manually** (local test server, see Task 13 setup):
  - add a sized variant, a single-variant card item, and a stock-0 back-order variant;
  - confirm that the count in "My Cart (N)" updates across tabs (via the `storage` event) and in the same tab (`cart:change`).
- [ ] **Step 4:** Run eslint (0 errors). **Commit.** `git commit -m "feat: add to cart on product page and cards; sold-out and back-order display"`

### Task 9: Cart page (`/cart` from `new/cart.html`)

**Files:**
- Create: `src/app/cart/page.js` (server shell: Header, banner/breadcrumb as on `/wishlist`, Footer) and `src/components/store/CartView.js` (client).
- Modify: none outside these files, unless template CSS classes are missing from `public/assets/css/style.css`. Compare with `new/assets/css/style.css`; they are identical, so nothing should be needed.

**Interfaces:**
- **Consumes:** `readCart`, `writeCart`, `setQty`, `removeLine` and `setCoupon` (Task 7); `POST /api/store/cart/quote`; wishlist `addItem`, `readWishlist` and `writeWishlist` (existing `src/lib/store/wishlist.js`).
- **Behaviour:** reproduce `new/cart.html` markup and classes.
  - Heading: "Shopping cart items (N Items)", where N = the sum of qty.
  - Rows show image, name, subtitle, colour, size, the qty spinner (calls `setQty`, then re-quotes, debounced 300 ms), price (`unitPrice × qty`, via `formatPrice`) and trash (`removeLine`).
  - "Save For Later" adds `{slug,size,color}` to the wishlist, then removes the line.
  - Line errors show in red under the row; the row stays removable.
  - **Summary:**
    - Subtotal.
    - Shipping and Tax: "Calculated at checkout".
    - Gross Total = subtotal − discount; a Discount line is added when a coupon applies.
    - The coupon input and Apply button (`setCoupon`, then re-quote; the result message shows under the box).
    - Net Total.
  - "Proceed to Checkout" links to `/checkout`. It is disabled while `hasErrors` or the cart is empty.
  - **Empty cart:** "Your cart is empty" with a "Continue shopping" link to `/store`.
- [ ] **Step 1: Implement.**
- [ ] **Step 2: Check manually.** Take screenshots at 1440 and 375 widths, compared against `new/cart.html` (every element present). Run eslint (0 errors).
- [ ] **Step 3: Commit.** `git commit -m "feat: cart page"`

### Task 10: Order model, checkout create, PayPal capture, emails, confirmation page

**Files:**
- Create:
  - `src/models/Order.js`;
  - `src/models/Counter.js`;
  - `src/lib/store/checkoutInput.js` (pure);
  - `src/lib/store/rateLimit.js` (pure);
  - `src/lib/store/captureRules.js` (pure);
  - `src/lib/store/orderEmails.js` (pure: builds `{subject, html, text}`);
  - `src/lib/store/orders.js` (ESM, server: `nextOrderNumber`, `createOrReusePendingOrder`, `decrementStockForOrder`, `sendOrderEmails`);
  - `src/app/api/store/checkout/route.js` (POST);
  - `src/app/api/store/orders/[id]/capture/route.js` (POST);
  - `src/app/store/order/[id]/page.js`;
  - tests `tests/storeCheckoutInput.test.js`, `tests/storeRateLimit.test.js`, `tests/storeCaptureRules.test.js`, `tests/storeOrderEmails.test.js`.

**Interfaces:**
- **Consumes:** `buildQuote` / `quoteLoader` (Task 7), `cartHash` (Task 2), `normalizeZip` / `zipMatchesState` / `isUsState` / `citiesForState` (Task 4), `createOrder` / `captureOrder` (`src/lib/paypal.js`), and `sendMail` (`src/lib/mailer.js`).
- **Produces:**
  - Order schema exactly as spec §5, plus `cartHash`. Indexes as in spec §5.
  - `Counter`: `{ _id: String, seq: Number }`.
  - `checkoutInput.js` `normalizeCheckoutInput(body, { methodType })` returns `{ ok, value: { contact, address|null, pickup|null, giftWrap, couponCode, shippingMethodId, items }, error }`:
    - contact name 1–100, phone 7–30 chars of `[0-9+()\-\s.]`, email simple regex, max 200;
    - for a ship address: `fullAddress` 1–200, `houseNo` ≤50, `street` ≤200, `city` 1–100, `state` as `isUsState`, zip as `normalizeZip` + `zipMatchesState` (error "ZIP code doesn't match the state"), country forced to "US";
    - for pickup: `state` as `isUsState`, and `city` must be in `citiesForState(state)` ("Choose a city from the list").
  - `rateLimit.js` `createRateLimiter({ limit, windowMs })` returns `{ hit(key, now = Date.now()): boolean }`, where `true` means allowed.
  - `captureRules.js` `captureDecision(order, { userId, paypalOrderId })` returns `"ok" | "already_paid" | "not_found" | "forbidden" | "bad_state"`. `amountMatches(captureResponse, total)` returns boolean: COMPLETED status, currency USD, and value equal to `total.toFixed(2)`.
  - `orderEmails.js`:
    - `buyerOrderEmail(order)`;
    - `adminOrderEmail(order, adminUrl)`;
    - `statusEmail(order)`.

    All interpolated values are HTML-escaped by a local `esc()`. Subjects: "Your FlagMag order FM-000123", "New store order FM-000123" (prefixed "[ACTION NEEDED] " when `needsReview.flag`), and "Your FlagMag order FM-000123 has shipped" / "…is ready for pickup".

- **Checkout route:**
  1. `requireAuth`, then the rate limiter (10 per 10 min per user id; 429 "Too many checkout attempts — try again in a few minutes").
  2. Load the settings and find the active method by `body.shippingMethodId`; if none, return 400 "Choose a shipping method". Validate with `normalizeCheckoutInput(body, { methodType: method.type })`, then run `quoteLoader` with `taxState = address?.state || pickup?.state`.
     - Refuse with 400 when `quote.hasErrors`, `methodError`, or the coupon was given but `coupon.ok === false` (that error message).
  3. Compute `cartHash(items, { couponCode, shippingMethodId, giftWrap, address, pickup })`.
  4. Reuse a `pending_payment` order with the same user + cartHash created in the last 30 min that still has `paypal.orderId`. Otherwise:
     - create the Order (snapshots from the quote lines, `backorderedQty: 0` initially);
     - call `createOrder({ amount: total, referenceId: String(order._id) })`;
     - store `paypal.orderId`.
  5. Return `ok({ orderId, paypalOrderId, totals })`.
- **Capture route:**
  1. `requireAuth`, then `captureDecision`. `already_paid` returns the order unchanged (Review Focus 2); `not_found` gives 404, `forbidden` 403, `bad_state` 409.
  2. Call `captureOrder`. If `!amountMatches`, set `needsReview {flag:true, reasons:["amount_mismatch"]}`, keep status `pending_payment`, push history, and return 409 "Payment amount mismatch — we'll contact you".
  3. Otherwise `decrementStockForOrder`:
     - per line, run a conditional `$inc` on `variants.$.stock` with `$gte: qty`;
     - on a miss, retry up to 3 times reading the current stock and taking `min(stock, qty)` with a conditional `$inc` matching that stock;
     - record `backorderedQty`;
     - if the product policy was `stop` and anything is short, add the reason `oversold`.
  4. `$inc` the coupon `usedCount`.
  5. Set status `paid`, `paidAt` and `captureId`, and push a history entry (`by: user id`, `note: "Payment captured"`).
  6. Save, then `sendOrderEmails` (try/catch, `console.error` on failure). Return `ok(order)`.
- **Order number:** `nextOrderNumber()` runs `Counter.findOneAndUpdate({_id:"order"},{$inc:{seq:1}},{upsert:true,new:true})` and returns `"FM-" + String(seq).padStart(6,"0")`.
- **Confirmation page `/store/order/[id]`:** a server component for the owner only (others get `notFound()`). It shows the number, a status label, lines with a back-order note, totals, method, address or "Pickup in <City>, <ST> — Pickup details will be emailed to you.", and contact details.

- [ ] **Step 1: Write failing tests**, covering:
  - `normalizeCheckoutInput`:
    - leading-zero ZIP accepted for MA;
    - a wrong-state ZIP rejected with the exact error;
    - ZIP+4 accepted;
    - a pickup city outside the list rejected;
    - an over-long name rejected;
    - country forced to "US".
  - `createRateLimiter`: allows 10 hits, blocks the 11th, allows again after the window.
  - `captureDecision`: each outcome, including `already_paid` for status `paid` with the same `paypalOrderId`.
  - `amountMatches`: "46.80" vs 46.8 is true; a different currency is false; PENDING is false.
  - Order emails: they escape `<script>` in the contact name; the subject prefix appears when flagged; the pickup copy appears for pickup orders; the back-order note appears when `backorderedQty > 0`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement the pure modules, then run `npm test` (PASS).
- [ ] **Step 4:** Implement the models, `orders.js`, both routes and the confirmation page.
- [ ] **Step 5:** Run eslint (0 errors). **Commit.** `git commit -m "feat: store orders, checkout create, PayPal capture, order emails"`

### Task 11: Checkout page (`/checkout` from `new/checkout.html`)

**Files:**
- Create:
  - `src/app/checkout/page.js` (server: `getCurrentUser()`, else `redirect("/login?redirect=/checkout")`; loads settings);
  - `src/components/store/CheckoutView.js` (client);
  - `src/components/store/StorePayPalButtons.js`.
- Modify: none, except the template's "Already have an account" anchor, which on this page links to `/login?redirect=/checkout`. It is shown only when no user; when logged in, show "Signed in as <email>" in the same spot.

**Interfaces:**
- **Consumes:** the cart (Task 7), `POST /api/store/cart/quote` (live summary), `GET /api/store/us-cities`, `US_STATES` (Task 4), `arrivalLabel` (Task 3), `POST /api/store/checkout` and `POST /api/store/orders/[id]/capture` (Task 10).
- **Behaviour:** reproduce the template sections in order, with their NOTE copy unchanged.
  - **Contact:** prefilled from the user.
  - **Shipping Method cards:** one per active method, with name, `arrivalLabel` and price. Preselect from `cart.preferredFulfilment`, else the first method.
  - **Delivery Address** (ship methods): the template field order, Pincode relabelled "ZIP *", a State `<select>` from `US_STATES`, and Country as a read-only "United States".
  - **Pickup location** (pickup methods): a State `<select>`, then a City `<select>` filled from the API. A short "Loading cities…" placeholder shows while fetching.
  - **Gift Options:** the checkbox with the price, hidden when `giftWrap.enabled` is false.
  - **Order Summary:** live through the quote, re-quoted on method, state, gift and coupon changes (debounce 300 ms). Lines: Subtotal, Discount (when > 0), Gift wrap (when selected), Shipping, Tax, Gross Total, the coupon box, Net Total.
  - **Payment:** `StorePayPalButtons` replaces "Proceed to Checkout" once the client-side field check passes; until then a disabled "Proceed to Checkout" shows with the first missing field named.
    - Load the SDK as `PayPalCheckout.js` does (`next/script`, client id `NEXT_PUBLIC_PAYPAL_CLIENT_ID`, `currency=USD`).
    - `createOrder` POSTs `/api/store/checkout` and returns `paypalOrderId`.
    - `onApprove` POSTs the capture, then clears the cart and goes to `/store/order/<id>`.
    - Show server errors (400/409/429) above the buttons.
  - **Empty cart:** redirect to `/cart`.
- [ ] **Step 1: Implement.**
- [ ] **Step 2: Check manually.**
  - Screenshots at 1440 and 375 against `new/checkout.html`.
  - Confirm that switching between ship and pickup swaps the address and pickup blocks and updates the tax.
- [ ] **Step 3:** Run eslint (0 errors). **Commit.** `git commit -m "feat: checkout page with PayPal"`

### Task 12: Admin orders

**Files:**
- Create:
  - `src/app/api/store/orders/route.js` (GET admin list);
  - `src/app/api/store/orders/[id]/route.js` (GET: owner or admin; PATCH: admin status move);
  - `src/app/admin/store/orders/page.js`;
  - `src/app/admin/store/orders/[id]/page.js`.
- Modify: `src/components/AdminLayout.js` (`{ label: "Orders", href: "/admin/store/orders", icon: "fa-solid fa-receipt", perm: "admin_only" }`, placed first in the Store section).

**Interfaces:**
- **Consumes:** `canTransition`, `nextStatuses` and `STATUS_LABELS` (Task 3); `statusEmail` (Task 10); `sendMail`.
- **Produces:**
  - `GET /api/store/orders?status=&q=&page=`: 25 per page, newest first.
    - `status` empty means every status except `pending_payment`.
    - `status=needs_review` filters `needsReview.flag`.
    - `q` matches the order number exactly (case-insensitive) or the contact email by exact regex.
    - Returns `ok(items, undefined, { meta: { total, page, pageCount } })`.
  - `PATCH /api/store/orders/[id]` with body `{ status, note? }`:
    - `!canTransition` gives 409 "Can't move an order from X to Y";
    - pushes history `{status, at, by: admin id, note}`;
    - sends `statusEmail` on shipped / ready_for_pickup (failure logged only).
- **Admin list:** number, date, buyer, items count, total, status label, a "Needs review" badge, and filters.
- **Admin detail:** every order field, the history timeline, one button per `nextStatuses` with an optional note, and next to Cancel the note "Refund the buyer in PayPal — refunds aren't automatic yet."
- [ ] **Step 1: Add a test** in `tests/storeOrderStatus.test.js` that `STATUS_LABELS` covers every `ORDER_STATUSES` entry. Run `npm test`.
- [ ] **Step 2: Implement** the routes and pages.
- [ ] **Step 3:** Run eslint (0 errors). **Commit.** `git commit -m "feat: admin store orders with status workflow"`

### Task 13: End-to-end verification

No new code, except fixes for what this task finds (each fix is a separate commit with a `fix:` message).

- [ ] **Step 1: Test environment** (as in Phase 1):
  - a detached worktree at `../flagmagMVP-sdd-test`;
  - a node_modules junction;
  - `.env.local` with `MONGODB_URI=mongodb://127.0.0.1:27017/flagmag_store_dev`, the PayPal **sandbox** credentials from `.env` (only if `PAYPAL_ENV` there is `sandbox`; otherwise stop and ask the user for sandbox keys), and the `GMAIL_*` variables unset so emails fail softly (check the logged error);
  - `npx next dev --webpack -p 3100`.

  Never use port 3000.
- [ ] **Step 2: Walk the flow** with the test admin `sdd-admin@test.local` and buyer `sdd-org@test.local`:
  1. Set state tax CA 7.25, gift wrap $5, and coupon `TEST10` (10%).
  2. Add a sized item and a back-order item to the cart.
  3. Check out with Standard to a CA address with ZIP 90210, using the coupon and gift wrap.
  4. Pay in the sandbox.
  5. Check the confirmation page, the decremented stock, `usedCount` = 1, and the back-order note.
  6. Repeat with a pickup order (MA → Boston).
  7. Force an oversold case: set stock 1 on a `stop` product, start checkout, then set stock 0 in the DB before approving. The order is flagged `oversold`.
  8. As admin, move each order through its statuses.
- [ ] **Step 3:** Production build in a separate worktree with `npm ci` and `npm run build` (Turbopack). Expected: exit 0.
- [ ] **Step 4:** Run `npm test` (all pass) and eslint (0 errors). Clean up the worktrees, the junction (`cmd /c rmdir`) and the test-server processes.
