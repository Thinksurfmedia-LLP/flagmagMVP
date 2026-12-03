const test = require("node:test");
const assert = require("node:assert/strict");
const { buildOrderFilter } = require("../src/lib/store/orderQuery.js");

test("default list hides pending_payment unless flagged", () => {
    assert.deepEqual(buildOrderFilter({}), { $or: [{ status: { $ne: "pending_payment" } }, { "needsReview.flag": true }] });
});
test("needs_review shows every flagged order", () => {
    assert.deepEqual(buildOrderFilter({ status: "needs_review" }), { "needsReview.flag": true });
});
test("specific status and unknown status", () => {
    assert.deepEqual(buildOrderFilter({ status: "paid" }), { status: "paid" });
    assert.equal(buildOrderFilter({ status: "bogus" }), null);
});
test("q is an exact, escaped, case-insensitive match", () => {
    const f = buildOrderFilter({ status: "paid", q: "a.b+c@x.com" });
    const re = f.$and[1].$or[1]["contact.email"];
    assert.ok(re.test("A.B+C@X.com"));
    assert.ok(!re.test("axb+c@x.com"));
    assert.ok(!re.test("zz a.b+c@x.com"));
    assert.ok(f.$and[1].$or[0].number.test("a.b+c@x.com"));
});
