// Pure per-category summary for the "Shop by Activity" tiles. CommonJS for `node --test`.
const { discountPercent } = require("./pricing");

/**
 * @param {{ category: any, price: number, compareAtPrice?: number|null, images?: string[] }[]} products
 *   active products, newest first
 * @returns {Map<string, { minPrice: number, bestDiscountPercent: number|null, coverImage: string|null, ratingAvg: number }>}
 *   keyed by String(category)
 */
function summarizeByCategory(products) {
    const out = new Map();
    const rating = new Map(); // key -> { sum, count }
    for (const p of products) {
        const key = String(p.category);
        const percent = discountPercent(p.price, p.compareAtPrice ?? null);
        const cover = p.images && p.images[0] ? p.images[0] : null;
        const count = Number(p.ratingCount) > 0 ? Number(p.ratingCount) : 0;
        const acc = rating.get(key) || { sum: 0, count: 0 };
        rating.set(key, { sum: acc.sum + (count ? Number(p.ratingAvg) * count : 0), count: acc.count + count });
        const prev = out.get(key);
        if (!prev) {
            out.set(key, { minPrice: p.price, bestDiscountPercent: percent, coverImage: cover });
            continue;
        }
        out.set(key, {
            minPrice: Math.min(prev.minPrice, p.price),
            bestDiscountPercent:
                percent === null ? prev.bestDiscountPercent : Math.max(prev.bestDiscountPercent ?? 0, percent),
            coverImage: prev.coverImage || cover,
        });
    }
    for (const [key, { sum, count }] of rating) {
        out.get(key).ratingAvg = count ? Math.round((sum / count) * 10) / 10 : 0;
    }
    return out;
}

/** Tile label: the discount is the best across the category, so it is an "Up to". */
function bestDiscountLabel(percent) {
    return percent === null || percent === undefined ? "" : `(Up to ${percent}% OFF)`;
}

module.exports = { summarizeByCategory, bestDiscountLabel };
