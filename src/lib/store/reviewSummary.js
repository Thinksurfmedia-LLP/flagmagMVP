// Pure review math: summary stats, scale markers, order-status eligibility.
const ELIGIBLE_ORDER_STATUSES = ["paid", "processing", "shipped", "ready_for_pickup", "completed"];
const FIT_VALUES = { small: 1, true: 2, large: 3 };

const round1 = (n) => Math.round(n * 10) / 10;
const mean = (nums) => (nums.length ? round1(nums.reduce((a, b) => a + b, 0) / nums.length) : null);

function summarize(reviews) {
    const list = (Array.isArray(reviews) ? reviews : []).filter(
        (r) => r && Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5
    );
    const histogram = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    let ratingSum = 0;
    let recommended = 0;
    for (const r of list) {
        histogram[r.rating] += 1;
        ratingSum += r.rating;
        if (r.recommend === true) recommended += 1;
    }
    const count = list.length;
    return {
        count,
        avg: count ? round1(ratingSum / count) : 0,
        recommendPct: count ? Math.round((recommended / count) * 100) : 0,
        histogram,
        comfortAvg: mean(list.map((r) => r.comfort).filter((c) => [1, 2, 3].includes(c))),
        fitAvg: mean(list.filter((r) => Object.hasOwn(FIT_VALUES, r.fit)).map((r) => FIT_VALUES[r.fit])),
    };
}

/** Position 0-100 on a three-point scale (1 -> 0, 2 -> 50, 3 -> 100); null stays null. */
function markerPercent(avg1to3) {
    if (avg1to3 === null || avg1to3 === undefined || Number.isNaN(Number(avg1to3))) return null;
    return Math.min(100, Math.max(0, ((Number(avg1to3) - 1) / 2) * 100));
}

const isEligibleStatus = (status) => ELIGIBLE_ORDER_STATUSES.includes(status);

module.exports = { summarize, markerPercent, isEligibleStatus, ELIGIBLE_ORDER_STATUSES };
