const test = require("node:test");
const assert = require("node:assert/strict");
const { summarizeByCategory } = require("../src/lib/store/categoryStats");

test("summarises lowest price, best discount and first available cover per category", () => {
    const m = summarizeByCategory([
        { category: "a", price: 30, compareAtPrice: null, images: [] },
        { category: "a", price: 25, compareAtPrice: 50, images: ["/x.jpg"] },
        { category: "a", price: 40, compareAtPrice: 50, images: ["/y.jpg"] },
        { category: "b", price: 10, images: ["/b.jpg"] },
    ]);
    assert.deepEqual(m.get("a"), { minPrice: 25, bestDiscountPercent: 50, coverImage: "/x.jpg", ratingAvg: 0 });
    assert.deepEqual(m.get("b"), { minPrice: 10, bestDiscountPercent: null, coverImage: "/b.jpg", ratingAvg: 0 });
});

test("returns an empty map for no products", () => {
    assert.equal(summarizeByCategory([]).size, 0);
});

test("bestDiscountLabel marks the discount as 'Up to'", () => {
    const { bestDiscountLabel } = require("../src/lib/store/categoryStats");
    assert.equal(bestDiscountLabel(50), "(Up to 50% OFF)");
    assert.equal(bestDiscountLabel(null), "");
});

test("ratingAvg is the count-weighted average over rated products, one decimal, else 0", () => {
    const m = summarizeByCategory([
        { category: "a", price: 1, ratingAvg: 5, ratingCount: 1 },
        { category: "a", price: 1, ratingAvg: 4, ratingCount: 3 },
        { category: "a", price: 1, ratingAvg: 0, ratingCount: 0 },
        { category: "b", price: 1 },
    ]);
    assert.equal(m.get("a").ratingAvg, 4.3);
    assert.equal(m.get("b").ratingAvg, 0);
});
