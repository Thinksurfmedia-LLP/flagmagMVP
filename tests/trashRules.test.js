const test = require("node:test");
const assert = require("node:assert/strict");
const {
    TRASH_TYPES,
    CASCADE_RULES,
    isTrashType,
    parseTrashQuery,
    parseRestoreRequest,
    cascadeRulesFor,
    restoreConfirmMessage,
    trashDisplayName,
} = require("../src/lib/trashRules.js");

const VALID_ID = "65a1b2c3d4e5f6a7b8c9d0e1";

test("parseTrashQuery accepts each trash type and defaults to player page 1", () => {
    for (const type of Object.keys(TRASH_TYPES)) {
        assert.deepEqual(parseTrashQuery({ type }), { ok: true, type, page: 1 });
    }
    assert.deepEqual(parseTrashQuery({}), { ok: true, type: "player", page: 1 });
});

test("parseTrashQuery rejects unknown types and prototype keys", () => {
    assert.equal(parseTrashQuery({ type: "users" }).ok, false);
    assert.equal(parseTrashQuery({ type: "constructor" }).ok, false);
});

test("parseTrashQuery clamps invalid pages to the first page", () => {
    assert.equal(parseTrashQuery({ type: "team", page: "3" }).page, 3);
    assert.equal(parseTrashQuery({ type: "team", page: "0" }).page, 1);
    assert.equal(parseTrashQuery({ type: "team", page: "abc" }).page, 1);
    assert.equal(parseTrashQuery({ type: "team", page: "2.5" }).page, 1);
});

test("parseRestoreRequest requires a known type and a valid ObjectId", () => {
    assert.deepEqual(parseRestoreRequest({ type: "game", id: VALID_ID }), { ok: true, type: "game", id: VALID_ID });
    assert.equal(parseRestoreRequest(null).ok, false);
    assert.equal(parseRestoreRequest({ type: "game", id: "not-an-id" }).ok, false);
    assert.equal(parseRestoreRequest({ type: "bogus", id: VALID_ID }).ok, false);
    assert.equal(parseRestoreRequest({ type: "game", id: { $ne: null } }).ok, false);
});

test("cascadeRulesFor returns linked games for teams only", () => {
    assert.deepEqual(cascadeRulesFor("player"), []);
    assert.deepEqual(cascadeRulesFor("game"), []);
    assert.equal(cascadeRulesFor("team")[0].type, "game");
    assert.deepEqual(cascadeRulesFor("league"), []);
    assert.deepEqual(cascadeRulesFor("unknown"), []);
});

test("every cascade child type is a known trash type", () => {
    for (const rules of Object.values(CASCADE_RULES)) {
        for (const rule of rules) assert.ok(isTrashType(rule.type), rule.type);
    }
});

test("restoreConfirmMessage names the games restored with a team, and nothing for leagues", () => {
    assert.equal(
        restoreConfirmMessage("team", "Trojans"),
        'Restore "Trojans"? Games deleted with it will be restored too.',
    );
    assert.equal(restoreConfirmMessage("league", "Fall"), 'Restore "Fall"?');
    assert.equal(
        restoreConfirmMessage("game", "A vs B"),
        'Restore "A vs B"? A game can only be restored while its teams and league are active.',
    );
});

test("team cascade filter matches games on either side", () => {
    const [rule] = cascadeRulesFor("team");
    assert.deepEqual(rule.filter(VALID_ID), { $or: [{ "teamA.teamId": VALID_ID }, { "teamB.teamId": VALID_ID }] });
});

test("trashDisplayName uses the name, or both team names for games", () => {
    assert.equal(trashDisplayName("player", { name: "Ada" }), "Ada");
    assert.equal(trashDisplayName("league", {}), "(unnamed)");
    assert.equal(trashDisplayName("game", { teamA: { name: "Red" }, teamB: { name: "Blue" } }), "Red vs Blue");
    assert.equal(trashDisplayName("game", {}), "TBD vs TBD");
});
