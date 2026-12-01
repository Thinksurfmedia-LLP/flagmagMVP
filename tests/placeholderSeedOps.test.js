const test = require("node:test");
const assert = require("node:assert/strict");
const { buildPlaceholderSeedOps } = require("../src/lib/placeholderSeedOps.js");

test("placeholder seed filter skips soft-deleted teams", () => {
    const [op] = buildPlaceholderSeedOps("org1", ["TBD"]);
    assert.deepEqual(op.updateOne.filter, { organization: "org1", name: "TBD", deletedAt: null });
    assert.equal(op.updateOne.upsert, true);
});

test("placeholder seed writes one upsert per name and sets isPlaceholder", () => {
    const ops = buildPlaceholderSeedOps("org1", ["TBD", "Winner"]);
    assert.equal(ops.length, 2);
    assert.deepEqual(ops.map((op) => op.updateOne.update.$setOnInsert.name), ["TBD", "Winner"]);
    assert.equal(ops[0].updateOne.update.$set.isPlaceholder, true);
});
