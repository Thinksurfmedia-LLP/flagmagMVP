const test = require("node:test");
const assert = require("node:assert/strict");
const { buyerOrderEmail, adminOrderEmail, statusEmail } = require("../src/lib/store/orderEmails.js");

const ADMIN_URL = "https://flagmag.test/admin/store/orders/abc";

const order = (over = {}) => ({
    _id: "abc",
    number: "FM-000123",
    status: "paid",
    contact: { name: "Jane Buyer", phone: "617-555-0100", email: "jane@example.com" },
    items: [{ name: "Team Tee", size: "L", color: "Black", sku: "TT-L", unitPrice: 20, qty: 2, backorderedQty: 0 }],
    fulfillment: {
        type: "ship",
        methodName: "Standard",
        price: 10,
        address: { fullAddress: "1 Beacon St", houseNo: "", street: "", city: "Boston", state: "MA", zip: "02108", country: "US" },
        pickup: null,
    },
    giftWrap: { selected: false, price: 0 },
    coupon: null,
    totals: { subtotal: 40, discount: 0, giftWrap: 0, shipping: 10, taxRate: 0, tax: 0, total: 50 },
    needsReview: { flag: false, reasons: [] },
    ...over,
});

const pickupOrder = () => order({
    fulfillment: { type: "pickup", methodName: "Pickup at ground", price: 0, address: null, pickup: { state: "MA", city: "Boston" } },
});

test("buyer email subject names the order number", () => {
    assert.equal(buyerOrderEmail(order()).subject, "Your FlagMag order FM-000123");
});

test("buyer email lists the lines, totals and address in html and text", () => {
    const { html, text } = buyerOrderEmail(order());
    for (const body of [html, text]) {
        assert.match(body, /Team Tee/);
        assert.match(body, /\$50\.00/);
        assert.match(body, /1 Beacon St/);
        assert.match(body, /Standard/);
    }
});

test("admin email subject is plain when not flagged", () => {
    assert.equal(adminOrderEmail(order(), ADMIN_URL).subject, "New store order FM-000123");
});

test("admin email subject gets the [ACTION NEEDED] prefix when flagged", () => {
    const flagged = order({ needsReview: { flag: true, reasons: ["oversold"] } });
    const email = adminOrderEmail(flagged, ADMIN_URL);
    assert.equal(email.subject, "[ACTION NEEDED] New store order FM-000123");
    assert.match(email.html, /oversold/);
});

test("admin email escapes <script> in the contact name and links to the admin order", () => {
    const evil = order({ contact: { name: "<script>alert(1)</script>", phone: "1", email: "a@b.co" } });
    const { html } = adminOrderEmail(evil, ADMIN_URL);
    assert.ok(!html.includes("<script>"), "raw script tag must not appear");
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(html.includes(`href="${ADMIN_URL}"`));
});

test("buyer email escapes product names", () => {
    const evil = order({ items: [{ name: "<img src=x onerror=1>", size: "", color: "", unitPrice: 1, qty: 1, backorderedQty: 0 }] });
    const { html } = buyerOrderEmail(evil);
    assert.ok(!html.includes("<img src=x"));
    assert.ok(html.includes("&lt;img src=x onerror=1&gt;"));
});

test("pickup orders get the pickup copy instead of an address", () => {
    for (const email of [buyerOrderEmail(pickupOrder()), adminOrderEmail(pickupOrder(), ADMIN_URL)]) {
        assert.ok(email.html.includes("Pickup in Boston, MA — Pickup details will be emailed to you."));
        assert.ok(email.text.includes("Pickup in Boston, MA — Pickup details will be emailed to you."));
    }
});

test("the back-order note appears only when a line has backorderedQty > 0", () => {
    const back = order({ items: [{ name: "Team Tee", size: "L", color: "Black", unitPrice: 20, qty: 2, backorderedQty: 1 }] });
    assert.match(buyerOrderEmail(back).html, /1 on back-order — ships when restocked/);
    assert.match(buyerOrderEmail(back).text, /1 on back-order — ships when restocked/);
    assert.doesNotMatch(buyerOrderEmail(order()).html, /back-order/);
});

test("discount and gift wrap lines show only when present", () => {
    const withExtras = order({
        coupon: { code: "SAVE10", type: "percent", value: 10, discount: 4 },
        giftWrap: { selected: true, price: 5 },
        totals: { subtotal: 40, discount: 4, giftWrap: 5, shipping: 10, taxRate: 0, tax: 0, total: 51 },
    });
    assert.match(buyerOrderEmail(withExtras).html, /Discount \(SAVE10\)/);
    assert.match(buyerOrderEmail(withExtras).html, /Gift wrap/);
    assert.doesNotMatch(buyerOrderEmail(order()).html, /Discount|Gift wrap/);
});

test("status email subjects for shipped and ready for pickup", () => {
    assert.equal(statusEmail(order({ status: "shipped" })).subject, "Your FlagMag order FM-000123 has shipped");
    assert.equal(statusEmail({ ...pickupOrder(), status: "ready_for_pickup" }).subject, "Your FlagMag order FM-000123 is ready for pickup");
    assert.ok(statusEmail({ ...pickupOrder(), status: "ready_for_pickup" }).html.includes("Pickup in Boston, MA"));
});

test("admin email for a pending PayPal payment is flagged and names the reason", () => {
    const held = order({ status: "pending_payment", needsReview: { flag: true, reasons: ["payment_pending"] } });
    const email = adminOrderEmail(held, ADMIN_URL);
    assert.equal(email.subject, "[ACTION NEEDED] New store order FM-000123");
    assert.match(email.html, /Payment is pending at PayPal/);
    assert.match(email.text, /Payment is pending at PayPal/);
});

test("admin email without an admin URL omits the admin link but keeps the order number", () => {
    for (const url of ["", undefined]) {
        const email = adminOrderEmail(order(), url);
        assert.ok(!email.html.includes("Open the order in admin"), "no link text");
        assert.ok(!email.html.includes("href="), "no anchor at all");
        assert.ok(!/Admin:/.test(email.text), "no Admin: line in text");
        assert.match(email.html, /FM-000123/);
        assert.match(email.text, /FM-000123/);
    }
});

test("admin email with an admin URL links to it in html and text", () => {
    const email = adminOrderEmail(order(), ADMIN_URL);
    assert.ok(email.html.includes(`href="${ADMIN_URL}"`));
    assert.ok(email.text.includes(`Admin: ${ADMIN_URL}`));
});

test("admin email labels the fulfilment_error and payment_unconfirmed reasons", () => {
    const { REASON_LABELS } = require("../src/lib/store/orderEmails.js");
    assert.equal(REASON_LABELS.fulfilment_error, "Stock/coupon update failed — check manually");
    assert.equal(REASON_LABELS.payment_unconfirmed, "PayPal result unknown — check PayPal");
    const email = adminOrderEmail(order({ needsReview: { flag: true, reasons: ["fulfilment_error"] } }), "");
    assert.match(email.text, /Stock\/coupon update failed — check manually/);
});
