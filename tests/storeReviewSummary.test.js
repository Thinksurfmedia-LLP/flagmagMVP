const test = require("node:test");
const assert = require("node:assert/strict");
const { summarize, markerPercent, isEligibleStatus, ELIGIBLE_ORDER_STATUSES } = require("../src/lib/store/reviewSummary.js");

test("empty set", () =>
    assert.deepEqual(summarize([]), { count: 0, avg: 0, recommendPct: 0, histogram: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }, comfortAvg: null, fitAvg: null }));
test("averages and histogram", () => {
    const s = summarize([
        { rating: 5, recommend: true, comfort: 3, fit: "true" },
        { rating: 4, recommend: false, comfort: null, fit: "small" },
        { rating: 4, recommend: true },
    ]);
    assert.equal(s.count, 3);
    assert.equal(s.avg, 4.3);
    assert.equal(s.recommendPct, 67);
    assert.deepEqual(s.histogram, { 5: 1, 4: 2, 3: 0, 2: 0, 1: 0 });
    assert.equal(s.comfortAvg, 3);
    assert.equal(s.fitAvg, 1.5);
});
test("marker", () => {
    assert.equal(markerPercent(2), 50);
    assert.equal(markerPercent(1.5), 25);
    assert.equal(markerPercent(1), 0);
    assert.equal(markerPercent(3), 100);
    assert.equal(markerPercent(null), null);
});
test("eligibility statuses", () => {
    assert.equal(isEligibleStatus("paid"), true);
    assert.equal(isEligibleStatus("completed"), true);
    assert.equal(isEligibleStatus("pending_payment"), false);
    assert.equal(isEligibleStatus("cancelled"), false);
    assert.deepEqual(ELIGIBLE_ORDER_STATUSES, ["paid", "processing", "shipped", "ready_for_pickup", "completed"]);
});
