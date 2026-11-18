const test = require("node:test");
const assert = require("node:assert/strict");
const { nyStartOfDayIso, nyEndOfDayIso, nyDateOf } = require("../src/lib/store/storeDates.js");

test("start of day in EST", () => assert.equal(nyStartOfDayIso("2026-12-01"), "2026-12-01T05:00:00.000Z"));
test("end of day in EDT", () => assert.equal(nyEndOfDayIso("2026-07-04"), "2026-07-05T03:59:59.999Z"));
test("start of day in EDT", () => assert.equal(nyStartOfDayIso("2026-07-04"), "2026-07-04T04:00:00.000Z"));
test("DST change days use the offset of that day", () => {
  assert.equal(nyStartOfDayIso("2026-03-08"), "2026-03-08T05:00:00.000Z");
  assert.equal(nyEndOfDayIso("2026-03-08"), "2026-03-09T03:59:59.999Z");
  assert.equal(nyStartOfDayIso("2026-11-01"), "2026-11-01T04:00:00.000Z");
});
test("nyDateOf gives the New York calendar date", () => {
  assert.equal(nyDateOf("2026-12-02T04:59:59.999Z"), "2026-12-01");
  assert.equal(nyDateOf("2026-12-02T05:00:00.000Z"), "2026-12-02");
});
test("empty or invalid input", () => {
  assert.equal(nyStartOfDayIso(""), null);
  assert.equal(nyEndOfDayIso("nope"), null);
  assert.equal(nyDateOf(null), "");
  assert.equal(nyDateOf("garbage"), "");
});
