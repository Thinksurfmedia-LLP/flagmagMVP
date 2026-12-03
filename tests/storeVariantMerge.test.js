const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeVariants, stripVariantMeta } = require("../src/lib/store/variantMerge.js");

const A = "a".repeat(24);
const existing = [{ _id: A, sku: "S", size: "S", color: "", colorHex: "", stock: 7 }];

test("keeps _id and current stock when admin did not touch stock", () => {
    const r = mergeVariants(existing, [{ _id: A, sku: "S2", size: "S", color: "", colorHex: "", stock: 9, stockOriginal: 9 }]);
    assert.equal(r.ok, true);
    assert.equal(r.value[0]._id, A);
    assert.equal(r.value[0].stock, 7);
    assert.equal(r.value[0].sku, "S2");
    assert.equal("stockOriginal" in r.value[0], false);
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
    assert.equal(r.value.length, 1);
    assert.equal(r.value[0]._id, undefined);
    assert.equal(r.value[0].stock, 3);
});
test("stripVariantMeta removes _id and stockOriginal for creates", () => {
    const out = stripVariantMeta([{ _id: "", sku: "M", stock: 3, stockOriginal: null }]);
    assert.deepEqual(out, [{ sku: "M", stock: 3 }]);
});
