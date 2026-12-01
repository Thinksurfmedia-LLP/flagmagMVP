const test = require("node:test");
const assert = require("node:assert/strict");
const { restoreConfirmMessage, pageAfterRestore } = require("../src/lib/trashRules.js");

test("player restore message does not mention games", () => {
    assert.equal(restoreConfirmMessage("player", "Ace"), 'Restore "Ace"?');
});

test("team restore message says games are restored too", () => {
    assert.match(restoreConfirmMessage("team", "Trojans"), /Games deleted with it will be restored too\./);
});

test("league restore message does not claim games were deleted with it", () => {
    assert.equal(restoreConfirmMessage("league", "Chino"), 'Restore "Chino"?');
});

test("game restore message states the team and league prerequisite", () => {
    const message = restoreConfirmMessage("game", "A vs B");
    assert.doesNotMatch(message, /restored too/);
    assert.match(message, /teams and league are active/);
});

test("pageAfterRestore steps back when the last row of a later page is restored", () => {
    assert.equal(pageAfterRestore(3, 1), 2);
});

test("pageAfterRestore stays put when rows remain or on the first page", () => {
    assert.equal(pageAfterRestore(3, 5), 3);
    assert.equal(pageAfterRestore(1, 1), 1);
});
