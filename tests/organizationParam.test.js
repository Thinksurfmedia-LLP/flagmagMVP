const test = require("node:test");
const assert = require("node:assert/strict");
const { parseOrganizationParam } = require("../src/lib/organizationParam.js");

test("treats a 24-hex value as an organization ObjectId", () => {
    const result = parseOrganizationParam("6a4ee71c291946c8faded498");
    assert.deepEqual(result, { kind: "id", id: "6a4ee71c291946c8faded498" });
});

test("treats a slug as a slug and lowercases it", () => {
    assert.deepEqual(parseOrganizationParam("XFlagFootball"), { kind: "slug", slug: "xflagfootball" });
    assert.deepEqual(parseOrganizationParam("xflag-football"), { kind: "slug", slug: "xflag-football" });
});

test("rejects empty, non-string and injection-shaped values", () => {
    assert.deepEqual(parseOrganizationParam(""), { kind: "invalid" });
    assert.deepEqual(parseOrganizationParam("   "), { kind: "invalid" });
    assert.deepEqual(parseOrganizationParam(null), { kind: "invalid" });
    assert.deepEqual(parseOrganizationParam(undefined), { kind: "invalid" });
    assert.deepEqual(parseOrganizationParam("{$ne:null}"), { kind: "invalid" });
    assert.deepEqual(parseOrganizationParam("org name"), { kind: "invalid" });
    assert.deepEqual(parseOrganizationParam("-leading"), { kind: "invalid" });
});
