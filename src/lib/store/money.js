// Integer-cent money helpers. Rounding is half-up (away from zero for negatives).
function toCents(dollars) {
    const n = Number(dollars);
    if (!Number.isFinite(n)) return 0;
    // toPrecision(15) strips binary float noise so 1.005 * 100 -> 100.5 -> 101
    const scaled = Number(Math.abs(n * 100).toPrecision(15));
    return (n < 0 ? -1 : 1) * Math.round(scaled);
}

function fromCents(cents) {
    return Math.round(Number(cents) || 0) / 100;
}

module.exports = { toCents, fromCents };
