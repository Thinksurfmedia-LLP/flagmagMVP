const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { includesDeleted, withLiveFilter, liveMatchStage, softDeleteFields } = require("../src/lib/softDelete.js");

test("includesDeleted is true only when withDeleted is set", () => {
    assert.equal(includesDeleted({ withDeleted: true }), true);
    assert.equal(includesDeleted({ withDeleted: false }), false);
    assert.equal(includesDeleted({}), false);
    assert.equal(includesDeleted(undefined), false);
});

test("withLiveFilter adds deletedAt null to a plain filter without mutating it", () => {
    const filter = { name: "Ace" };
    const next = withLiveFilter(filter, {});
    assert.deepEqual(next, { name: "Ace", deletedAt: null });
    assert.deepEqual(filter, { name: "Ace" });
});

test("withLiveFilter leaves the filter alone when withDeleted is set", () => {
    const filter = { name: "Ace" };
    assert.equal(withLiveFilter(filter, { withDeleted: true }), filter);
});

test("withLiveFilter keeps a caller's own deletedAt condition", () => {
    const filter = { _id: "x", deletedAt: { $ne: null } };
    assert.equal(withLiveFilter(filter, {}), filter);
});

test("withLiveFilter handles an empty or missing filter", () => {
    assert.deepEqual(withLiveFilter(undefined, undefined), { deletedAt: null });
    assert.deepEqual(withLiveFilter({}, {}), { deletedAt: null });
});

test("liveMatchStage returns a leading $match unless deleted docs are wanted", () => {
    assert.deepEqual(liveMatchStage({}), { $match: { deletedAt: null } });
    assert.equal(liveMatchStage({ withDeleted: true }), null);
});

test("softDeleteFields stamps a Date and keeps a valid actor id", () => {
    const now = new Date("2026-01-02T03:04:05Z");
    const actor = new mongoose.Types.ObjectId();
    const fields = softDeleteFields(actor, now);
    assert.equal(fields.deletedAt, now);
    assert.equal(fields.deletedBy, actor);
});

test("softDeleteFields accepts a 24-hex string actor id", () => {
    const hex = "64b7f0c2a1b2c3d4e5f60718";
    assert.equal(String(softDeleteFields(hex).deletedBy), hex);
});

test("softDeleteFields stores null for a missing or malformed actor", () => {
    assert.equal(softDeleteFields().deletedBy, null);
    assert.equal(softDeleteFields(null).deletedBy, null);
    assert.equal(softDeleteFields("not-an-id").deletedBy, null);
    assert.equal(softDeleteFields(12345).deletedBy, null);
});

test("softDeleteFields stamps a caller-supplied timestamp so parent and children match", () => {
    const now = new Date("2026-12-01T10:00:00Z");
    assert.equal(softDeleteFields(null, now).deletedAt, now);
});
