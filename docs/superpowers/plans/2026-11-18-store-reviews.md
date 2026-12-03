# Store Phase 2B — Reviews Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the static reviews block with real reviews:
- buyers who purchased a product can review it once logged in, and their reviews go live after admin approval;
- admins can enter reviews themselves;
- every star display on the store shows real averages.

**Architecture:**
- A `Review` collection holds the reviews. Pure CommonJS modules hold validation, eligibility and summary math.
- The product caches `ratingAvg` and `ratingCount`, recomputed whenever an approved review set changes, so listings never aggregate per request.
- The template block in `src/components/store/ProductReviews.js` keeps its markup and is fed by a summary plus a paginated list.

**Tech Stack:** Next.js 16 App Router (JavaScript), Mongoose 9, `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-18-store-checkout-reviews-design.md` §9. **Prerequisite:** plan `docs/superpowers/plans/2026-11-18-store-checkout.md` is complete (it provides the `Order` model, `createRateLimiter` and `orderStatus`).

## Global Constraints

- Every Global Constraint of plan 2A applies (pure-module rules, API envelope, auth helpers, `/login?redirect=`, no `console.log`, no Co-Authored-By, never stage the three untracked user paths, local DB only).
- **Template fidelity:** every element of the current reviews block stays. That includes:
  - the average;
  - "Recommended : N%";
  - the 5→1 bars with counts;
  - "N Ratings";
  - the Comfort scale (Uncomfortable / Average / Very Comfortable);
  - the Fit scale (Too small / true to Size / Too Large);
  - "Write a Review";
  - the topic chips (Fit, Comfort, Satisfaction, Color, Fabric Weight, Material, Purchase, Quality, Wearing);
  - "Filter by star rating" 5–1;
  - "Sort by".
- **Review limits:**
  - `rating` is an integer 1–5;
  - `title` ≤ 120 and `body` 1–2000 (trimmed);
  - `authorName` 1–80;
  - `comfort` ∈ {1,2,3} or null;
  - `fit` ∈ {"small","true","large"} or null;
  - `topics` is a subset of the nine chip labels above (exact case).
- **Status** is `pending | approved | hidden`. Buyer reviews start `pending`; admin-created reviews start `approved`.
- **Eligible order statuses:** `paid, processing, shipped, ready_for_pickup, completed`.
- **Pagination and limits:** the public list is 10 per page. Review creation is rate-limited to 5 per user per hour.
- **Exact copy:**
  - "Thanks — your review will appear after approval."
  - "Only customers who bought this item can review it."
  - "No reviews yet"
  - "Verified buyer"
  - "Only enter genuine customer feedback (US FTC rule on fake reviews, 2024)."

## Review Focus

1. **A buyer with only a `pending_payment` (unpaid) or `cancelled` order** is not eligible. *Pinned in Task 1 (`isEligible`).*
2. **The same buyer submitting twice (double click)** gets 409 "You've already reviewed this product", not a second review. *Pinned in Task 2 by the unique partial index plus duplicate-key mapping, checked manually.*
3. **Hiding or deleting the only approved review** resets the product to `ratingAvg 0 / ratingCount 0`, and the block shows "No reviews yet" (not NaN). *Pinned in Task 1 (`summarize([])`).*
4. **The Comfort and Fit scale markers when no review gave comfort or fit** are hidden, not placed at 0. *Pinned in Task 1 (`comfortAvg: null`).*
5. **A review body containing HTML** renders as text (React escaping); no `dangerouslySetInnerHTML`. *Checked in Task 3 review.*

---

### Task 1: Review model, input validation, eligibility, summary math

**Files:**
- Create:
  - `src/models/Review.js`;
  - `src/lib/store/reviewInput.js` (pure);
  - `src/lib/store/reviewSummary.js` (pure);
  - `src/lib/store/reviews.js` (ESM, server: `recomputeProductRating(productId)`, `isUserEligible(userId, productId)`).
- Modify: `src/models/Product.js` (`ratingAvg: { type: Number, default: 0 }`, `ratingCount: { type: Number, default: 0 }`).
- Test: `tests/storeReviewInput.test.js`, `tests/storeReviewSummary.test.js`.

**Interfaces:**
- **Produces:**
  - **Review schema**, as spec §9:
    - fields: `product`, `user` (default null), `source`, `authorName`, `rating`, `recommend`, `comfort`, `fit`, `topics`, `title`, `body`, `status`, `verified`, `reviewedAt` (default now), timestamps;
    - unique partial index `{ product: 1, user: 1 }` with `partialFilterExpression: { user: { $type: "objectId" } }`;
    - index `{ product: 1, status: 1, reviewedAt: -1 }`.
  - **`reviewInput.js`:**
    - `REVIEW_TOPICS` (the nine labels);
    - `normalizeReviewInput(body, { source: "buyer" | "admin" })` returns `{ ok, value | error }`.
      - Admin input also accepts `authorName` (required) and `reviewedAt` (ISO date, not in the future).
      - For buyers, `authorName` comes from the session later, not from the body.
  - **`reviewSummary.js`:**
    - `summarize(reviews)` returns `{ count, avg, recommendPct, histogram: {5,4,3,2,1}, comfortAvg: number|null, fitAvg: number|null }`.
      - `avg` is rounded to one decimal, and is 0 when count is 0.
      - `recommendPct` is a rounded integer percentage of `recommend === true`.
      - `fitAvg` maps small=1, true=2, large=3.
    - `markerPercent(avg1to3)`: 0–100 position on a three-point scale (1 → 0, 2 → 50, 3 → 100), or null for null input.
    - `isEligibleStatus(status): boolean`.
    - `ELIGIBLE_ORDER_STATUSES`.
  - **`reviews.js`:**
    - `recomputeProductRating(productId)` aggregates the approved reviews and `$set`s `ratingAvg` and `ratingCount`.
    - `isUserEligible(userId, productId)` returns `true` if an Order exists with the user, `items.product`, and `status ∈ ELIGIBLE_ORDER_STATUSES`.

- [ ] **Step 1: Write failing tests.**

```js
// tests/storeReviewSummary.test.js
const { summarize, markerPercent, isEligibleStatus } = require("../src/lib/store/reviewSummary.js");
test("empty set", () => assert.deepEqual(summarize([]), { count: 0, avg: 0, recommendPct: 0, histogram: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }, comfortAvg: null, fitAvg: null }));
test("averages and histogram", () => {
  const s = summarize([{ rating: 5, recommend: true, comfort: 3, fit: "true" }, { rating: 4, recommend: false, comfort: null, fit: "small" }, { rating: 4, recommend: true }]);
  assert.equal(s.count, 3); assert.equal(s.avg, 4.3); assert.equal(s.recommendPct, 67);
  assert.deepEqual(s.histogram, { 5: 1, 4: 2, 3: 0, 2: 0, 1: 0 }); assert.equal(s.comfortAvg, 3); assert.equal(s.fitAvg, 1.5);
});
test("marker", () => { assert.equal(markerPercent(2), 50); assert.equal(markerPercent(1.5), 25); assert.equal(markerPercent(null), null); });
test("eligibility statuses", () => {
  assert.equal(isEligibleStatus("paid"), true); assert.equal(isEligibleStatus("completed"), true);
  assert.equal(isEligibleStatus("pending_payment"), false); assert.equal(isEligibleStatus("cancelled"), false);
});
```

  Add `reviewInput` tests that check:
  - rating 0 and 6 and 4.5 are rejected ("Rating must be 1 to 5 stars");
  - an empty body is rejected;
  - a body of 2001 chars is rejected;
  - an unknown topic is rejected;
  - comfort 4 is rejected;
  - fit "huge" is rejected;
  - admin input without `authorName` is rejected;
  - a future `reviewedAt` is rejected;
  - a valid buyer body returns the trimmed fields.

- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement the modules, the model and the Product fields.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -m "feat: review model, validation and rating summary"`

### Task 2: Review APIs

**Files:**
- Create:
  - `src/app/api/store/products/[id]/reviews/route.js` (`[id]` is the product **slug**, matching the existing segment name);
  - `src/app/api/store/reviews/route.js`;
  - `src/app/api/store/reviews/[id]/route.js`.

**Interfaces:**
- **Consumes:** Task 1 modules; `createRateLimiter` (plan 2A, `src/lib/store/rateLimit.js`); `requireAuth` and `requireSiteAdmin`; `getAuthState` / `getCurrentUser` for the optional viewer.
- **Produces:**
  - **`GET /api/store/products/<slug>/reviews?star=&topic=&sort=newest|highest|lowest&page=`** (public, approved only).
    - Returns `ok({ summary, items, viewer: { loggedIn, eligible, alreadyReviewed } }, undefined, { meta: { total, page, pageCount } })`.
    - `summary` covers **all** approved reviews (unfiltered); `items` are filtered and paginated at 10.
    - Each item: `{ _id, authorName, rating, recommend, comfort, fit, topics, title, body, verified, reviewedAt }`. No user id is exposed.
    - Topic filter: `topics` contains the label.
    - Sorts: newest = `reviewedAt -1, _id -1`; highest = `rating -1, reviewedAt -1`; lowest = `rating 1, reviewedAt -1`.
  - **`POST` to the same route** (`requireAuth`):
    1. The rate limiter (5 per hour per user; 429).
    2. `normalizeReviewInput(body, {source:"buyer"})`.
    3. `isUserEligible`, else 403 "Only customers who bought this item can review it."
    4. Create with `status:"pending"`, `verified:true` and `authorName` = the user's name.
    5. Duplicate key gives 409 "You've already reviewed this product". Success returns `created({ status: "pending" })`.
  - **`GET /api/store/reviews?status=pending|approved|hidden&product=&page=`** (admin; 25 per page; populates product name and slug).
  - **`POST /api/store/reviews`** (admin). Body: `{ productId, ...fields, authorName, reviewedAt? }`. Creates `source:"admin"`, `status:"approved"`, `verified:false`, `user:null`, then `recomputeProductRating`.
  - **`PATCH /api/store/reviews/[id]`** (admin): `{ status }` and/or editable fields (admin-source reviews only for fields). Then `recomputeProductRating`.
  - **`DELETE /api/store/reviews/[id]`** (admin): hard delete, then `recomputeProductRating`.
- [ ] **Step 1: Implement.**
- [ ] **Step 2: Check manually** against the local DB, using curl or the test server:
  - an eligible buyer posts → `pending`;
  - posting again → 409;
  - an ineligible user → 403;
  - an admin approves → the product's `ratingAvg` updates;
  - an admin hides the last review → 0/0.
- [ ] **Step 3:** Run eslint (0 errors). **Commit.** `git commit -m "feat: store review APIs with buyer eligibility and moderation"`

### Task 3: Public reviews block and real stars

**Files:**
- Modify:
  - `src/components/store/ProductReviews.js` (becomes a client component fed by the API);
  - `src/app/store/[slug]/page.js` (price stars from `product.ratingAvg`);
  - `src/components/store/ActivityCarousel.js` (tile stars);
  - `src/lib/store/categoryStats.js` (add the weighted `ratingAvg` per category);
  - `src/lib/store/catalog.js` (pass it through in `listCategoriesWithCounts`).
- Create:
  - `src/components/store/StarRating.js` (`{ value: number, label?: string }`: renders the template's `ul.star-rating` with full, half (`fa-star-half-stroke`) and empty (`fa-regular fa-star`) icons and an `aria-label` "Rated X out of 5");
  - `src/components/store/ReviewFormModal.js`.
- Test: extend `tests/storeBadges.test.js`, or create `tests/storeCategoryStats.test.js` if category stats has no test file, for the weighted category average.

**Interfaces:**
- **Consumes:** the Task 2 GET/POST; `summarize` / `markerPercent` output shape; `REVIEW_TOPICS`.
- **Produces:**
  - `summarizeByCategory` additionally returns `ratingAvg` = Σ(avg×count)/Σcount over the category's active products with count > 0, rounded to one decimal, or 0.
  - The `StarRating` rounding rule: a fraction ≥ .75 is a full star, ≥ .25 is a half star.
- **Behaviour:**
  - **Keep the existing JSX structure and class names.** Replace the literals as follows:
    - "4.9" → `summary.avg.toFixed(1)`;
    - "Recommended : 98%" → `recommendPct`;
    - the bar widths → `histogram[n] / count`;
    - the counts → `histogram[n]`;
    - "321 Ratings" → "N Ratings";
    - the scale markers → `markerPercent` (hidden when null).
  - When `count === 0`, the average spot shows "No reviews yet", the bars sit at 0 and the stars render empty.
  - Topic chips toggle `?topic=`; star filters toggle `?star=`; "Sort by" maps to `sort`. These are client state that refetch; page numbers sit under the list.
  - Each review item shows `StarRating`, title, body, author, date (en-US short) and a "Verified buyer" badge when `verified`.
  - **"Write a Review":**
    - When logged out, link to `/login?redirect=/store/<slug>`.
    - When not eligible, a disabled button with `title` and visible small text "Only customers who bought this item can review it."
    - When already reviewed, a disabled button with the text "You've reviewed this product".
    - Otherwise open `ReviewFormModal`.
  - **`ReviewFormModal`** reuses the focus-trap pattern of `SizeGuideModal`. Its fields: stars (radio 1–5), recommend yes/no, comfort (3 radios with the scale labels), fit (3 radios), topic checkboxes, title and body. On success it shows "Thanks — your review will appear after approval." and closes.
  - The product page price stars and the activity tile stars use `StarRating` with the real averages (tiles stay without a number, as before).
- [ ] **Step 1: Write a failing test** for the weighted `ratingAvg` in `summarizeByCategory`. Run `npm test` → FAIL; implement; → PASS.
- [ ] **Step 2: Implement** the components.
- [ ] **Step 3: Check manually.**
  - Screenshot the product page reviews block with 0 reviews and with 3 approved reviews, at 1440 and 375, against the current block and the template.
  - Submit a review as an eligible buyer.
- [ ] **Step 4:** Run eslint (0 errors). **Commit.** `git commit -m "feat: live product reviews block and real star ratings"`

### Task 4: Admin review moderation and admin-entered reviews

**Files:**
- Create:
  - `src/app/admin/store/reviews/page.js`;
  - `src/components/store/admin/AdminReviewForm.js`.
- Modify:
  - `src/components/AdminLayout.js` (`{ label: "Reviews", href: "/admin/store/reviews", icon: "fa-solid fa-star", perm: "admin_only" }` after Orders);
  - `src/app/admin/store/products/[id]/page.js` (or the ProductForm footer): an "Add review" link to `/admin/store/reviews?add=<productId>`.

**Interfaces:**
- **Consumes:** the Task 2 admin APIs; `REVIEW_TOPICS`.
- **Behaviour:**
  - **Tabs:** Pending (default, with a count badge), Approved and Hidden.
  - **Each row:** product name (linked to the public page), author, source (Buyer / Admin), stars, title, a body excerpt, the date, and the actions Approve / Hide / Delete. Delete asks first ("Delete this review permanently?").
  - **"Add review"** opens `AdminReviewForm`. Its fields: a product select (active products), author name, date (default today, no future), stars, recommend, comfort, fit, topics, title and body. The FTC notice shows above the submit button.
  - When `?add=<productId>`, the form opens with that product preselected.
- [ ] **Step 1: Implement.**
- [ ] **Step 2: Check manually:** approve, hide and delete a buyer review and confirm the product page updates; add an admin review and confirm it shows without the "Verified buyer" badge.
- [ ] **Step 3: Verify.**
  - Run `npm test` (all pass) and eslint (0 errors).
  - Run the production build in a separate worktree (`npm ci && npm run build`); expect exit 0.
  - Clean up the worktrees, junction and processes.
- [ ] **Step 4: Commit.** `git commit -m "feat: admin review moderation and admin-entered reviews"`
