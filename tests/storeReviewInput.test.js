const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeReviewInput, REVIEW_TOPICS } = require("../src/lib/store/reviewInput.js");

const buyer = (over = {}) => normalizeReviewInput({ rating: 5, body: "Great", recommend: true, ...over }, { source: "buyer" });
const admin = (over = {}) => normalizeReviewInput({ rating: 5, body: "Great", recommend: true, authorName: "Sam", ...over }, { source: "admin" });

test("nine topics", () => assert.equal(REVIEW_TOPICS.length, 9));
test("rejects ratings 0, 6 and 4.5", () => {
    for (const rating of [0, 6, 4.5]) {
        const r = buyer({ rating });
        assert.equal(r.ok, false);
        assert.equal(r.error, "Rating must be 1 to 5 stars");
    }
});
test("rejects empty body", () => {
    assert.equal(buyer({ body: "   " }).ok, false);
    assert.equal(buyer({ body: undefined }).ok, false);
});
test("body length boundary", () => {
    assert.equal(buyer({ body: "a".repeat(2000) }).ok, true);
    assert.equal(buyer({ body: "a".repeat(2001) }).ok, false);
});
test("rejects unknown topic", () => assert.equal(buyer({ topics: ["Fit", "Nope"] }).ok, false));
test("rejects bad comfort and fit", () => {
    assert.equal(buyer({ comfort: 4 }).ok, false);
    assert.equal(buyer({ fit: "huge" }).ok, false);
});
test("admin requires authorName", () => assert.equal(admin({ authorName: "" }).ok, false));
test("rejects future reviewedAt, accepts past", () => {
    assert.equal(admin({ reviewedAt: new Date(Date.now() + 86400000).toISOString() }).ok, false);
    assert.equal(admin({ reviewedAt: "2024-01-02T00:00:00.000Z" }).ok, true);
    assert.equal(admin({ reviewedAt: "garbage" }).ok, false);
});
test("tolerates up to 5 minutes of clock skew and clamps to now", () => {
    const before = Date.now();
    const r = admin({ reviewedAt: new Date(before + 4 * 60 * 1000).toISOString() });
    assert.equal(r.ok, true);
    assert.ok(r.value.reviewedAt.getTime() <= Date.now());
    assert.ok(r.value.reviewedAt.getTime() >= before);
    assert.equal(admin({ reviewedAt: new Date(before + 6 * 60 * 1000).toISOString() }).ok, false);
});
test("valid buyer body returns trimmed fields and ignores authorName", () => {
    const r = buyer({ title: "  Nice  ", body: "  Loved it  ", recommend: true, comfort: 2, fit: "true", topics: ["Fit", "Quality"], authorName: "Hacker" });
    assert.equal(r.ok, true);
    assert.deepEqual(r.value, { rating: 5, title: "Nice", body: "Loved it", recommend: true, comfort: 2, fit: "true", topics: ["Fit", "Quality"] });
});
test("buyer defaults for optional fields", () => {
    const r = buyer();
    assert.deepEqual(r.value, { rating: 5, title: "", body: "Great", recommend: true, comfort: null, fit: null, topics: [] });
});
test("recommend must be an explicit boolean for buyer and admin", () => {
    const msg = "Please say whether you'd recommend this product";
    for (const make of [buyer, admin]) {
        for (const recommend of [undefined, null, "yes", 1]) {
            const r = make({ recommend });
            assert.equal(r.ok, false);
            assert.equal(r.error, msg);
        }
    }
});
test("recommend false is accepted", () => {
    assert.equal(buyer({ recommend: false }).value.recommend, false);
    assert.equal(admin({ recommend: false }).value.recommend, false);
});
