const test = require("node:test");
const assert = require("node:assert/strict");
const {
    STATS_VIEWER_ROLE,
    userRoles,
    canUseStatsApp,
    isStatsAppViewOnly,
    permissionGateRefusal,
} = require("../src/lib/statsAppAccess.js");

test("stats viewer role slug is stats_viewer", () => {
    assert.equal(STATS_VIEWER_ROLE, "stats_viewer");
});

test("userRoles prefers the roles array and falls back to the single role", () => {
    assert.deepEqual(userRoles({ role: "viewer", roles: ["statistician", "player"] }), ["statistician", "player"]);
    assert.deepEqual(userRoles({ role: "statistician", roles: [] }), ["statistician"]);
    assert.deepEqual(userRoles({ role: "statistician" }), ["statistician"]);
    assert.deepEqual(userRoles(null), []);
    assert.deepEqual(userRoles({}), []);
});

test("statisticians and stats viewers can sign in to the stats app", () => {
    assert.equal(canUseStatsApp(["statistician"]), true);
    assert.equal(canUseStatsApp(["stats_viewer"]), true);
    assert.equal(canUseStatsApp(["player", "stats_viewer"]), true);
});

test("everyone else is kept out of the stats app", () => {
    assert.equal(canUseStatsApp(["viewer"]), false);
    assert.equal(canUseStatsApp(["organizer"]), false);
    assert.equal(canUseStatsApp(["admin"]), false);
    assert.equal(canUseStatsApp([]), false);
    assert.equal(canUseStatsApp(undefined), false);
});

test("a stats viewer with no recording role is view-only", () => {
    assert.equal(isStatsAppViewOnly(["stats_viewer"]), true);
    assert.equal(isStatsAppViewOnly(["stats_viewer", "player"]), true);
});

test("any recording role overrides stats viewer", () => {
    assert.equal(isStatsAppViewOnly(["stats_viewer", "statistician"]), false);
    assert.equal(isStatsAppViewOnly(["stats_viewer", "organizer"]), false);
    assert.equal(isStatsAppViewOnly(["stats_viewer", "admin"]), false);
});

test("the seeded Stats Viewer role holds no permissions", () => {
    // Any permission at all is dangerous: apiAuth's PERMISSION_COMPATIBILITY
    // lets e.g. game_view satisfy a manage_games gate (game reset, create...).
    const { DEFAULT_ROLES } = require("../src/models/Role.js");
    const role = DEFAULT_ROLES.find((r) => r.slug === STATS_VIEWER_ROLE);
    assert.ok(role, "stats_viewer must be a default role");
    assert.deepEqual(role.permissions, []);
});

test("view-only users are refused by every permission gate", () => {
    assert.equal(permissionGateRefusal({ roles: ["stats_viewer"] }).status, 403);
    assert.equal(permissionGateRefusal({ role: "stats_viewer" }).status, 403);
    assert.equal(permissionGateRefusal({ roles: ["stats_viewer", "player"], permissions: ["game_view"] }).status, 403);
});

test("permission gates are unchanged for everyone else", () => {
    assert.equal(permissionGateRefusal({ roles: ["statistician"] }), null);
    assert.equal(permissionGateRefusal({ roles: ["stats_viewer", "statistician"] }), null);
    assert.equal(permissionGateRefusal({ roles: ["organizer"] }), null);
});

test("plain statisticians are not view-only", () => {
    assert.equal(isStatsAppViewOnly(["statistician"]), false);
    assert.equal(isStatsAppViewOnly([]), false);
    assert.equal(isStatsAppViewOnly(undefined), false);
});
