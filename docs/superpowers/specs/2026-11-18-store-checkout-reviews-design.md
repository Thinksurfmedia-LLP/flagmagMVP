# FlagMag Store Phase 2 — Cart, Checkout, Orders, Reviews — Design

**Date:** 2026-11-18 · **Status:** design approved in chat, spec awaiting review
**Builds on:** `docs/superpowers/specs/2026-11-17-store-design.md` (Phase 1 catalog + template fidelity). Every rule there still applies, especially **Template fidelity (binding)**: nothing in `new/cart.html`, `new/checkout.html` or the store-details reviews block may be dropped.

**Delivery:** one spec, two plans run back to back:
- **2A — Cart, checkout, orders** (sections 1–8)
- **2B — Reviews** (section 9)

## Product-owner decisions (2026-11-18)

| Topic | Decision |
|---|---|
| Pickup location | Buyer picks a US **state → city** from a library list. Library: `zipcodes` (BSD, ~42k US ZIPs with city/state). Not `country-state-city` (GPL-3.0). |
| Shipping | Admin-defined methods and prices. |
| Tax | Admin sets a **% per US state** (50 states + DC; blank = 0%). |
| Guest checkout | Not now. Checkout requires login. |
| Order emails | Same inbox as demo requests: `DEMO_REQUEST_NOTIFY_EMAIL`, falling back to `GMAIL_USER`, sent through `src/lib/mailer.js`. |
| Out of stock | Both behaviours, chosen per product: **Stop selling** (default) or **Allow back-order**. |
| Coupons | Built now. |
| Gift wrap | Built now. |
| Reviews | Admins can enter reviews. Logged-in buyers who purchased the product can rate and review it. Buyer reviews need **admin approval** before they show. |

## Assumptions (confirmed by owner "yes go ahead")

1. The cart works logged out. `/checkout` redirects to `/login?next=/checkout`. The template's "Already have an account" link points to the same login URL.
2. A pickup order records only state and city. Copy everywhere reads: "Pickup details will be emailed to you." The admin arranges the exact spot.
3. Tax base = items after coupon discount + gift wrap. Shipping is not taxed. Tax state = the delivery address state, or the pickup state.
4. The sold-out policy lives on the product (`soldOutPolicy: "stop" | "backorder"`, default `"stop"`).

## 0. Prerequisite fixes (first tasks of 2A)

These are carried from the Phase 1 parked list (see the `store-decisions` memory, R12).

- **Product PUT keeps variant ids.**
  - A variant arriving with an `_id` that matches an existing variant updates that variant in place.
  - A variant with no matching `_id` is new.
  - A variant left out of the payload is deleted. Carts referencing it show "This option is no longer available" at quote time, and past orders are unaffected because they keep a snapshot.
- **Stock edits are deliberate.** PUT sets `stock` only when the admin changed it in the form. The form sends the original value alongside; if the stored stock moved since the form loaded, the API returns 409 "Stock changed since you opened this product — reload". This stops an admin save from wiping out decrements made by sales.
- **Status survives saves.** PUT without `status` keeps the current status instead of resetting to draft.
- **No mixing variant types.** A product cannot mix a no-option variant (empty size and color) with sized or coloured variants.

## 1. Cart

- **Storage:** localStorage key `flagmag.cart.v1`, holding `{ items: [{ productId, variantId, qty }] }`.
  - Max 50 lines; qty is 1–99 per line.
  - Change event `cart:change`, mirroring the wishlist pattern (`src/lib/store/wishlist.js`).
- **Pure module** `src/lib/store/cart.js`: addItem (merges the same variant), setQty, removeItem, parseStored, chunk, pruneMissing.
- **Adding to the cart:**
  - Product page: "Add to cart" adds the selected variant. A size or colour must be chosen when the product has them. Afterwards a toast shows "Added to cart · View cart".
  - Cards (listing, related, wishlist): products with exactly one variant add directly. Products with options still link to `/store/<slug>?qty=N`.
- **Getting to the cart:** neither the site header nor the templates have a cart icon, and the header is shared site-wide, so it stays untouched. Instead:
  - a "My Cart (N)" button sits beside the existing "My Wishlist" button on `/store`;
  - the product page shows the same button beside the wishlist heart;
  - the add-to-cart toast links to the cart.
- **`/cart` page, from `new/cart.html`:**
  - Item rows show image, name, subtitle, colour, size, the qty spinner, price and trash.
  - "Save For Later" moves the line to the wishlist, keeping its size and colour.
  - Heading: "Shopping cart items (N Items)".
  - Order summary:
    - Subtotal.
    - Shipping: "Calculated at checkout".
    - Tax: "Calculated at checkout".
    - Gross Total = subtotal minus any coupon.
    - The coupon box.
    - Net Total.
    - "Proceed to Checkout".
  - The coupon code is kept in the cart storage (`couponCode`) and re-checked at checkout.
- **Pricing source:** `POST /api/store/cart/quote` with `{ items, couponCode? }` returns the current lines, using the server price and stock state. It also returns line errors (gone, inactive, variant deleted, over the stock limit under "stop") and a coupon result. The browser never decides a price.

## 2. Checkout page (`/checkout`, from `new/checkout.html`)

The checkout page is a server component that requires a session; logged-out visitors are redirected to login.

1. **Contact information:** Full Name, Phone Number and Email Address, prefilled from the User and editable for this order.
2. **Shipping method:** the template's radio cards, one per active method. Each card shows the name, "Arrives <date>" or "Arrives <date> – <date>", and the price.
   - Arrival dates are computed in business days (Mon–Fri) from today, in the store timezone `America/New_York`.
   - The pickup method shows "Pickup details will be emailed" instead of arrival dates.
3. **Delivery address** (shipping methods only). The template's fields are adapted for the US:
   - Full Address \*;
   - House No.;
   - Street Name;
   - City \*;
   - ZIP \* (replaces "Pincode");
   - State \* (dropdown of 50 states + DC);
   - Country: fixed "United States", read-only.

   ZIP must be 5 digits, or ZIP+4, and must belong to the chosen state per `zipcodes`.
4. **Pickup location** (pickup method only): a State dropdown, then a City dropdown loaded from `GET /api/store/us-cities?state=XX`. That route runs on the server, so the ZIP data never ships to the browser.
5. **Gift options:** the "Add a gift wrap" checkbox with its price. It is hidden only if the admin turns gift wrap off.
6. **Order summary:** Subtotal, Discount (added line), Gift wrap (added line, shown only when ticked), Shipping, Tax, Gross Total, the coupon box, and Net Total.
7. **Payment:** PayPal buttons take the place of "Proceed to Checkout" once the form validates. The existing `src/components/payments/PayPalCheckout.js` loading pattern is reused. The NOTE text stays as in the template.

**Live summary:** totals recompute through `POST /api/store/checkout/quote` (same body as checkout, without creating anything), debounced on change.

## 3. Pricing engine (pure, `src/lib/store/orderPricing.js`)

`priceOrder({ lines, coupon, shippingMethod, giftWrap, taxRatePercent })` returns `{ subtotal, discount, giftWrap, shipping, taxBase, tax, total }`.

All money is handled in integer cents internally and returned in dollars, to two decimals.

1. `subtotal` = Σ unitPrice × qty.
2. `discount`:
   - For a percent coupon: `round(subtotal × pct / 100)`.
   - For a fixed coupon: `min(value, subtotal)`.
   - The coupon never takes the subtotal below 0.
3. `taxBase` = subtotal − discount + giftWrap.
4. `tax` = `round(taxBase × rate / 100)`, using half-up rounding on cents.
5. `total` = taxBase + shipping + tax.

## 4. Payment flow

1. **`POST /api/store/checkout`** (logged in). Body: `{ items, couponCode?, contact, shippingMethodId, address? | pickup?, giftWrap }`.
   - The server reloads products, validates every line and the policy (see 6), validates the coupon (see 7), applies the shipping method, looks up the state tax rate and prices the order.
   - It creates an `Order` with status `pending_payment`, then a PayPal order with `amount.value = total`, using `referenceId = order._id`.
   - A repeat call with the same cart within 30 minutes reuses the pending Order. A cart hash is stored on the order for that.
   - Returns `{ orderId, paypalOrderId, totals }`.
2. **`POST /api/store/orders/[id]/capture`** (must be the owner). Body: `{ paypalOrderId }`. The route:
   1. Loads the order; it must be `pending_payment` and match `paypalOrderId`.
   2. Captures through PayPal.
   3. Verifies the capture status is COMPLETED and that amount and currency equal `order.totals.total` / USD.
   4. Decrements stock per line, atomically (see 6).
   5. Increments the coupon's `usedCount` with `$inc`.
   6. Sets status `paid`, `paidAt` and `paypal.captureId`, and pushes a history entry.
   7. Sends the emails (see 8). Email failure is logged and does not fail the capture.
   8. Returns the order.
   - A double capture call on a `paid` order returns the order unchanged (idempotent).
   - An amount mismatch marks the order `needsReview` with reason `amount_mismatch`; stock is not decremented.
3. **Confirmation page:** `/store/order/[id]` (owner only). It shows the order number, lines, totals, method and address or pickup state/city, and a back-order note when relevant.
4. **Abandoned orders:** `pending_payment` orders older than 24h are ignored. They are excluded from lists by default and need no cron.

## 5. Order model (`src/models/Order.js`)

- `number`: unique string "FM-" + a zero-padded counter (via a `Counter` model, `findOneAndUpdate $inc`, upsert).
- `user`: ref User, required.
- `contact`: `{ name, phone, email }`.
- `items[]`, each a snapshot: `{ product, variantId, name, slug, image, sku, size, color, unitPrice, qty, backorderedQty }`.
- `fulfillment`: `{ type: "ship" | "pickup", methodId, methodName, price, address: { fullAddress, houseNo, street, city, state, zip, country: "US" } | null, pickup: { state, city } | null }`.
- `giftWrap`: `{ selected, price }`.
- `coupon`: `{ code, type, value, discount } | null`.
- `totals`: `{ subtotal, discount, giftWrap, shipping, taxRate, tax, total }`.
- `cartHash`.
- `paypal`: `{ orderId, captureId }`.
- `status`: `pending_payment | paid | processing | shipped | ready_for_pickup | completed | cancelled`.
- `needsReview`: `{ flag: Boolean, reasons: [String] }`. The reasons are `oversold` and `amount_mismatch`.
- `history[]`: `{ status, at, by, note }`.
- `paidAt`; timestamps.

Indexes:
- `{ user: 1, createdAt: -1 }`;
- `{ status: 1, createdAt: -1 }`;
- `{ "paypal.orderId": 1 }`;
- `{ "items.product": 1, user: 1, status: 1 }` (for the review eligibility check).

**Allowed status moves (admin):**
- paid → processing | cancelled;
- processing → shipped (ship orders) | ready_for_pickup (pickup orders) | cancelled;
- shipped | ready_for_pickup → completed.

Each move pushes a history entry. Cancelling a paid order does **not** refund automatically in 2A; the admin refunds in PayPal. A note on the screen says so.

## 6. Stock policy

Product gains `soldOutPolicy: "stop" | "backorder"` (default `"stop"`). The admin editor gets a "When sold out" select.

- **Display:**
  - Under `stop`, a variant with stock 0 can't be selected, shows "Sold out", and "Add to cart" is disabled. The low-stock rule from Phase 1 ("Only N left") stays.
  - Under `backorder`, a variant with stock 0 stays selectable and shows "Back-order — ships when restocked".
- **Quote and checkout validation:** under `stop`, a qty above stock is an error ("Only N left") and checkout is refused until fixed. Under `backorder`, any qty is allowed.
- **Capture decrement:** per line, run `updateOne({ _id, "variants._id": v, "variants.stock": { $gte: qty } }, { $inc: { "variants.$.stock": -qty } })`.
  - If no row matches under `backorder`: take what is left (set stock to 0 atomically by reading the current value in a retry loop, max 3 tries), and record `backorderedQty = qty − taken` on the order line.
  - If no row matches under `stop` (someone bought the last units between checkout and capture): payment has already been taken, so do the same as back-order, then flag the order `needsReview.reasons += "oversold"`. Admin email subject is prefixed "[ACTION NEEDED]".
- Stock never goes below 0.

## 7. Coupons

New model `src/models/Coupon.js`:
- `code`: unique, stored uppercase, A–Z, 0–9 and `-`, 3–30 chars.
- `type`: `percent | fixed`.
- `value`: percent 1–100, or fixed > 0 in dollars.
- `minSubtotal`: default 0.
- `startsAt`, `endsAt`: optional.
- `maxUses`: optional; null = unlimited.
- `usedCount`: default 0.
- `active`: default true.
- Timestamps.

Pure validator `src/lib/store/couponRules.js`: `checkCoupon(coupon, { subtotal, now })` returns `{ ok, reason }`. Possible reasons:
- `not_found`;
- `inactive`;
- `not_started`;
- `expired`;
- `min_subtotal` (with the amount);
- `used_up`.

Each reason maps to user copy, for example "This coupon needs a $50 subtotal".

The coupon is checked at quote time, at checkout time, and counted at capture. A use limit can be exceeded by at most the number of concurrent checkouts; that is accepted and documented.

**Admin:** `/admin/store/coupons` (list, create, edit, deactivate) and API routes `/api/store/coupons` and `/api/store/coupons/[id]` (site admin only).

## 8. Settings, admin and emails

**StoreSettings gains:**
- `shippingMethods[]`: `{ _id, name, type: "ship" | "pickup", price, minDays, maxDays, active, sortOrder }`.
  - The seed default matches the template: Pickup at ground $0 (pickup); Standard $10, 3–6 days; Express 3-Day $20, 3–3 days. The admin edits these.
  - At most one active pickup method.
- `taxRates`: `{ [stateCode]: percent }`, with 0–20 allowed and two decimals.
- `giftWrap`: `{ enabled, price }`, default `{ enabled: true, price: 5 }`.

The existing `/admin/store/settings` page gets three new sections: Shipping methods, Tax by state (a table of 51 inputs), and Gift wrap.

**Admin orders:**
- `/admin/store/orders`: list, filterable by status, with search by order number or email. Paginated at 25 and excludes `pending_payment` by default. A "Needs review" badge shows on flagged orders.
- `/admin/store/orders/[id]`: order detail, the status-move buttons (section 5), and the history.
- AdminLayout "Store" section gains **Orders** and **Coupons**.

**Emails** (HTML plus a text alternative), sent after capture:
- **Buyer:** "Your FlagMag order FM-000123". Contains lines, totals, method, address or "Pickup in <City>, <ST> — details will be emailed", and a back-order note.
- **Admin** (`DEMO_REQUEST_NOTIFY_EMAIL || GMAIL_USER`): "New store order FM-000123", or "[ACTION NEEDED] …" when flagged. Contains the same content plus the buyer contact and a link to the admin order.
- **Buyer status email:** sent when the admin moves an order to shipped or ready_for_pickup.

**US cities:** `GET /api/store/us-cities?state=XX` returns sorted unique city names from `zipcodes` for that state. The response is cacheable (`Cache-Control: public, max-age=86400`). An unknown state returns 400.

## 9. Reviews (plan 2B)

**Model** `src/models/Review.js`:
- `product` (ref, required);
- `user` (ref; null for admin-entered);
- `source`: `buyer | admin`;
- `authorName`;
- `rating` 1–5 (integer);
- `recommend` (Boolean);
- `comfort`: `1 | 2 | 3` (Uncomfortable / Average / Very Comfortable), optional;
- `fit`: `small | true | large`, optional;
- `topics[]`: subset of Fit, Comfort, Satisfaction, Color, Fabric Weight, Material, Purchase, Quality, Wearing;
- `title` (max 120);
- `body` (max 2000);
- `status`: `pending | approved | hidden`;
- `verified` (Boolean: true only for buyer reviews backed by a paid order);
- `reviewedAt` (date shown; the admin can set it for admin-entered reviews);
- Timestamps.

The unique partial index `{ product: 1, user: 1 }` is restricted to `user` not null, so each buyer gets one review per product.

**Eligibility:** logged in, and has an order with `status ∈ { paid, processing, shipped, ready_for_pickup, completed }` containing the product, and has no existing review for that product. Admins are not limited.

**Public block (template kept exactly).** All values are computed from approved reviews:
- the average (one decimal);
- "Recommended : N%";
- the 5→1 bars with counts;
- "N Ratings";
- the Comfort and Fit scales, with the marker at the average position;
- the "Write a Review" button;
- the topic chips, which filter the list;
- "Filter by star rating";
- "Sort by" (Newest, Highest, Lowest);
- the review list, paginated at 10.

The product page price stars and the Shop-by-Activity tile stars switch to the real average. With no reviews, the block shows "No reviews yet" in place of the numbers, and the stars render empty.

**Write a Review button:**
- Logged out: goes to login.
- Not eligible: shows a tooltip, "Only customers who bought this item can review it."
- Eligible: opens a modal form with every field.
- Submitting gives "Thanks — your review will appear after approval."

**Admin:**
- `/admin/store/reviews` is the moderation queue, with tabs pending, approved and hidden, plus approve, hide and delete actions.
- An "Add review" form, also reachable from the product editor, takes the same fields plus author name and date.
- Admin-entered reviews never carry the "Verified buyer" badge.
- The admin form shows: "Only enter genuine customer feedback (US FTC rule on fake reviews, 2024)."

**API:**
- `GET /api/store/products/[slug]/reviews` (public, approved only, with summary and filters);
- `POST` to the same route (an eligible buyer creates a pending review);
- `GET /api/store/reviews` (admin, all statuses);
- `POST /api/store/reviews` (admin create, approved);
- `PATCH /api/store/reviews/[id]` (status or fields, admin);
- `DELETE /api/store/reviews/[id]` (admin).

Product caches its `ratingAvg` and `ratingCount`, recomputed on each approve, hide, delete or edit so that listings don't aggregate per request.

## Security and validation

- **Server is authoritative:** every price, discount, shipping cost, tax and total is computed on the server; client totals are display only.
- **PayPal check:** the captured amount must equal the stored total, or the order is flagged.
- **Access:**
  - Order read and capture: owner only. Admin routes: `requireSiteAdmin()`.
  - Review create: an eligibility check on the server.
- **Input limits:** contact name 100, phone 30, email (format check), address fields 200, review text limits as above. Strings are trimmed, and HTML is escaped when rendered (React default). Email templates escape every interpolated value.
- **Rate limits:** checkout create is capped at 10 per user per 10 minutes (in-memory guard per process, acceptable at this scale). Review create is capped at 5 per user per hour.
- **Secrets:** no secrets in the client. The PayPal client id is the existing public variable.

## Testing

- **Unit (`node --test`):** orderPricing (rounding, coupon caps, zero tax, gift wrap), couponRules (every reason), the business-day arrival calculation, cart.js, the stock-policy decision helper, the order status machine, review summary aggregation, review eligibility, the US-city and ZIP↔state helper, and the settings input validation for shipping and tax.
- **API checks:** quote and checkout validation errors; capture idempotency; amount mismatch flagging; oversold flagging. Mongo-dependent paths are checked in the manual run.
- **Manual end-to-end:** run on the local DB `flagmag_store_dev` with the PayPal **sandbox** (never the `.env` Atlas DB):
  1. Add to cart, then quote.
  2. Checkout with the ship method and with pickup.
  3. Pay with a coupon and gift wrap.
  4. Check the stock decrement.
  5. Buy a back-order product and an oversold product.
  6. Check the admin status moves and the emails.
  7. Submit a review, approve it, and check the summary.
- **Visual:** screenshots of `/cart`, `/checkout` and the reviews block against the `new/*.html` templates.
- **Build:** `npm run build` (Turbopack) passes; eslint reports 0 errors.

## Out of scope (later phases)

- PayPal refunds from admin and "My orders" for buyers (Phase 3).
- Guest checkout.
- Personalisation (Phase 4).
- PayPal webhook.
- Inventory reservations.
- Per-user coupon limits.
- Review photos and helpful votes.
