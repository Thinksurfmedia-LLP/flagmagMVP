const test = require("node:test");
const assert = require("node:assert/strict");
const {
    ALL_ORGANIZATIONS,
    managedOrganizationIds,
    canManageOrganizationId,
    canManageAnyOf,
} = require("../src/lib/orgScope.js");

const ORG_A = "69f580a6e7729de622495f7a";
const ORG_B = "69ce785e268fc7ba310d26ff";

test("site admin manages every organization", () => {
    const ids = managedOrganizationIds(["admin"], { organization: null, roleOrganizations: {} });
    assert.equal(ids, ALL_ORGANIZATIONS);
    assert.equal(canManageOrganizationId(ids, ORG_B), true);
});

test("organizer manages only the organizations linked to the organizer role", () => {
    const ids = managedOrganizationIds(["organizer", "statistician"], {
        organization: null,
        roleOrganizations: { organizer: [ORG_A], statistician: [ORG_B] },
    });
    assert.equal(canManageOrganizationId(ids, ORG_A), true);
    assert.equal(canManageOrganizationId(ids, ORG_B), false);
});

test("organizer link stored as a single id (not an array) is accepted", () => {
    const ids = managedOrganizationIds(["organizer"], { roleOrganizations: { organizer: ORG_A } });
    assert.equal(canManageOrganizationId(ids, ORG_A), true);
});

test("older organizer accounts fall back to their primary organization", () => {
    const ids = managedOrganizationIds(["organizer"], { organization: ORG_A, roleOrganizations: {} });
    assert.equal(canManageOrganizationId(ids, ORG_A), true);
    assert.equal(canManageOrganizationId(ids, ORG_B), false);
});

test("primary organization does not widen an organizer who has explicit links", () => {
    // e.g. organizer of A who also plays in B
    const ids = managedOrganizationIds(["organizer", "player"], {
        organization: ORG_B,
        roleOrganizations: { organizer: [ORG_A] },
    });
    assert.equal(canManageOrganizationId(ids, ORG_B), false);
});

test("non-organizer roles manage nothing", () => {
    for (const roles of [["player"], ["statistician"], ["stats_viewer"], ["viewer"], []]) {
        const ids = managedOrganizationIds(roles, { organization: ORG_A, roleOrganizations: { statistician: [ORG_A] } });
        assert.equal(canManageOrganizationId(ids, ORG_A), false, roles.join(","));
    }
});

test("missing or empty target organization is never manageable by an organizer", () => {
    const ids = managedOrganizationIds(["organizer"], { roleOrganizations: { organizer: [ORG_A] } });
    assert.equal(canManageOrganizationId(ids, null), false);
    assert.equal(canManageOrganizationId(ids, undefined), false);
    assert.equal(canManageOrganizationId(ids, ""), false);
});

test("ObjectId-like values are compared by string", () => {
    const ids = managedOrganizationIds(["organizer"], { roleOrganizations: { organizer: [{ toString: () => ORG_A }] } });
    assert.equal(canManageOrganizationId(ids, { toString: () => ORG_A }), true);
});

test("canManageAnyOf: true when at least one candidate org is managed", () => {
    const ids = managedOrganizationIds(["organizer"], { roleOrganizations: { organizer: [ORG_A] } });
    assert.equal(canManageAnyOf(ids, [ORG_B, ORG_A]), true);
    assert.equal(canManageAnyOf(ids, [ORG_B]), false);
    assert.equal(canManageAnyOf(ids, []), false);
    assert.equal(canManageAnyOf(ALL_ORGANIZATIONS, []), true);
});

const { orgCoversCounty } = require("../src/lib/orgScope.js");
const COUNTY_SD = "69cf345b268fc7ba310d28f9";

test("orgCoversCounty matches by county id", () => {
    const locs = [{ county: COUNTY_SD, countyName: "", stateAbbr: "" }];
    assert.equal(orgCoversCounty(locs, { countyId: COUNTY_SD }), true);
    assert.equal(orgCoversCounty(locs, { countyId: "69cf345b268fc7ba310d2000" }), false);
});

test("orgCoversCounty matches by state + county name, ignoring case and spaces", () => {
    const locs = [{ county: null, countyName: "San Diego", stateAbbr: "CA" }];
    assert.equal(orgCoversCounty(locs, { countyName: " san diego ", stateAbbr: "ca" }), true);
    assert.equal(orgCoversCounty(locs, { countyName: "San Diego", stateAbbr: "TX" }), false);
    assert.equal(orgCoversCounty(locs, { countyName: "Orange", stateAbbr: "CA" }), false);
});

test("orgCoversCounty never matches on empty names", () => {
    const locs = [{ county: null, countyName: "", stateAbbr: "" }];
    assert.equal(orgCoversCounty(locs, { countyName: "", stateAbbr: "" }), false);
    assert.equal(orgCoversCounty([], { countyId: COUNTY_SD }), false);
    assert.equal(orgCoversCounty(undefined, { countyId: COUNTY_SD }), false);
});
