const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePublicQuery, buildPublicFilter, buildAdminFilter, MAX_PAGE } = require("../src/lib/store/reviewQuery.js");

test("parsePublicQuery defaults to newest, page 1, no filters", () => {
    const q = parsePublicQuery({});
    assert.deepEqual(q, { star: null, topic: null, sortKey: "newest", sort: { reviewedAt: -1, _id: -1 }, page: 1 });
});
test("parsePublicQuery maps each sort", () => {
    assert.deepEqual(parsePublicQuery({ sort: "highest" }).sort, { rating: -1, reviewedAt: -1, _id: -1 });
    assert.deepEqual(parsePublicQuery({ sort: "lowest" }).sort, { rating: 1, reviewedAt: -1, _id: -1 });
    assert.equal(parsePublicQuery({ sort: "$where" }).sortKey, "newest");
});
test("parsePublicQuery accepts star 1-5 only", () => {
    assert.equal(parsePublicQuery({ star: "4" }).star, 4);
    for (const bad of ["0", "6", "4.5", "abc", "", "4abc", "[$ne]"]) assert.equal(parsePublicQuery({ star: bad }).star, null);
});
test("parsePublicQuery accepts only known topics", () => {
    assert.equal(parsePublicQuery({ topic: "Fabric Weight" }).topic, "Fabric Weight");
    assert.equal(parsePublicQuery({ topic: "fit" }).topic, null);
    assert.equal(parsePublicQuery({ topic: "x" }).topic, null);
});
test("parsePublicQuery clamps page to 1..MAX_PAGE", () => {
    assert.equal(parsePublicQuery({ page: "0" }).page, 1);
    assert.equal(parsePublicQuery({ page: "-3" }).page, 1);
    assert.equal(parsePublicQuery({ page: "junk" }).page, 1);
    assert.equal(parsePublicQuery({ page: "7" }).page, 7);
    assert.equal(parsePublicQuery({ page: "999999" }).page, MAX_PAGE);
});
test("buildPublicFilter scopes to approved reviews plus star and topic", () => {
    assert.deepEqual(buildPublicFilter("p1", { star: null, topic: null }), { product: "p1", status: "approved" });
    assert.deepEqual(buildPublicFilter("p1", { star: 5, topic: "Fit" }), { product: "p1", status: "approved", rating: 5, topics: "Fit" });
});
test("buildAdminFilter validates status and product", () => {
    assert.deepEqual(buildAdminFilter({}), { ok: true, filter: {} });
    const a = "a".repeat(24);
    assert.deepEqual(buildAdminFilter({ status: "pending", product: a }), { ok: true, filter: { status: "pending", product: a } });
    assert.equal(buildAdminFilter({ status: "bogus" }).ok, false);
    assert.equal(buildAdminFilter({ product: "{$ne:1}" }).ok, false);
});
