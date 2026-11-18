// Pure star math for StarRating. CommonJS for `node --test`.
const STAR_COUNT = 5;
const FULL_FROM = 0.75;
const HALF_FROM = 0.25;

/** @param {number} value 0-5 @returns {("full"|"half"|"empty")[]} five entries */
function starFills(value) {
    const v = Number.isFinite(value) ? Math.min(STAR_COUNT, Math.max(0, value)) : 0;
    const whole = Math.floor(v);
    const fraction = v - whole;
    return Array.from({ length: STAR_COUNT }, (_, i) => {
        if (i < whole) return "full";
        if (i > whole) return "empty";
        if (fraction >= FULL_FROM) return "full";
        return fraction >= HALF_FROM ? "half" : "empty";
    });
}

module.exports = { starFills, STAR_COUNT };
