const test = require("node:test");
const assert = require("node:assert/strict");
const {
    PRIVATE_PLAYER_FIELDS,
    publicPlayerView,
    isPlayerSelf,
    isPlayerManagerRole,
} = require("../src/lib/playerPrivacy.js");

test("admins and organizers hold a player-manager role", () => {
    assert.equal(isPlayerManagerRole({ roles: ["admin"] }), true);
    assert.equal(isPlayerManagerRole({ roles: ["player", "organizer"] }), true);
    assert.equal(isPlayerManagerRole({ role: "organizer" }), true);
});

test("players, free agents, viewers and stats viewers do not", () => {
    for (const role of ["player", "free_agent", "viewer", "stats_viewer", "statistician", "team_manager"]) {
        assert.equal(isPlayerManagerRole({ roles: [role] }), false, role);
    }
    assert.equal(isPlayerManagerRole(null), false);
    assert.equal(isPlayerManagerRole({ roles: [], role: "player" }), false);
});

const player = {
    _id: "69f580a6e7729de622495f7a",
    user: "69ce785e268fc7ba310d26ff",
    name: "Sam Rivera",
    email: "sam@example.com",
    phone: "555-0100",
    address: "1 Main St",
    photo: "/uploads/sam.jpg",
    organization: "69ce785e268fc7ba310d2600",
};

test("public view drops email, phone and address", () => {
    const view = publicPlayerView(player);
    for (const field of PRIVATE_PLAYER_FIELDS) assert.equal(field in view, false, field);
    assert.equal(view.name, "Sam Rivera");
    assert.equal(view.photo, "/uploads/sam.jpg");
});

test("public view drops the linked user account id", () => {
    assert.equal("user" in publicPlayerView(player), false);
});

test("public view does not change the original player", () => {
    publicPlayerView(player);
    assert.equal(player.email, "sam@example.com");
});

test("public view of nothing is nothing", () => {
    assert.equal(publicPlayerView(null), null);
});

test("a signed-in user is the player when the player links to them", () => {
    assert.equal(isPlayerSelf({ id: "69ce785e268fc7ba310d26ff" }, player), true);
});

test("another user, a signed-out visitor or an unlinked player is not self", () => {
    assert.equal(isPlayerSelf({ id: "aaaaaaaaaaaaaaaaaaaaaaaa" }, player), false);
    assert.equal(isPlayerSelf(null, player), false);
    assert.equal(isPlayerSelf({ id: "69ce785e268fc7ba310d26ff" }, { ...player, user: null }), false);
});
