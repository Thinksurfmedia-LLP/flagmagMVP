const test = require("node:test");
const assert = require("node:assert/strict");
const { addBusinessDays, todayInStore, arrivalLabel } = require("../src/lib/store/shippingDates.js");

const NOW = new Date("2026-11-18T15:00:00Z");

test("addBusinessDays skips weekend (Fri -> Mon)", () => {
    assert.equal(addBusinessDays("2026-11-20", 1), "2026-11-23");
});

test("addBusinessDays with zero days returns the same date", () => {
    assert.equal(addBusinessDays("2026-11-18", 0), "2026-11-18");
});

test("addBusinessDays from a weekend starts counting on Monday", () => {
    assert.equal(addBusinessDays("2026-11-21", 1), "2026-11-23");
});

test("addBusinessDays crosses a month boundary", () => {
    assert.equal(addBusinessDays("2026-11-30", 1), "2026-12-01");
});

test("todayInStore uses New York time", () => {
    assert.equal(todayInStore(new Date("2026-11-19T03:00:00Z")), "2026-11-18");
});

test("arrivalLabel range uses en dash", () => {
    assert.equal(arrivalLabel({ type: "ship", minDays: 3, maxDays: 6 }, NOW), "Arrives Mon, 11/23 – Thu, 11/26");
});

test("arrivalLabel single-day", () => {
    assert.equal(arrivalLabel({ type: "ship", minDays: 3, maxDays: 3 }, NOW), "Arrives Mon, 11/23");
});

test("arrivalLabel pickup", () => {
    assert.equal(arrivalLabel({ type: "pickup", minDays: 0, maxDays: 0 }, new Date()), "Pickup details will be emailed");
});

test("arrivalLabel does not pad month/day", () => {
    assert.equal(arrivalLabel({ type: "ship", minDays: 1, maxDays: 1 }, new Date("2026-02-03T15:00:00Z")), "Arrives Wed, 2/4");
});
