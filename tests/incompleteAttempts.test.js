const test = require("node:test");
const assert = require("node:assert/strict");
const {
    addUnattributedPass,
    mergeUnattributedPasses,
    buildUnattributedPassWarning,
    isUnattributablePassType,
    UNATTRIBUTED_PASSER_WARNING,
} = require("../src/lib/unattributedPasses.js");

test("only completions and incompletions are attributable pass attempts", () => {
    assert.equal(isUnattributablePassType("incomplete"), true);
    assert.equal(isUnattributablePassType("completion"), true);
    assert.equal(isUnattributablePassType("interception"), false);
    assert.equal(isUnattributablePassType("run"), false);
});

test("unresolved incompletion lands in the team's unattributed bucket", () => {
    const byTeam = addUnattributedPass({}, "Chargers", "incomplete");
    assert.deepEqual(byTeam.Chargers, {
        unattributedPassAttempts: 1,
        unattributedCompletions: 0,
        unattributedIncompletions: 1,
    });
});

test("unresolved completion counts as an attempt and a completion", () => {
    const byTeam = addUnattributedPass({}, "Chargers", "completion");
    assert.deepEqual(byTeam.Chargers, {
        unattributedPassAttempts: 1,
        unattributedCompletions: 1,
        unattributedIncompletions: 0,
    });
});

test("unattributed tallies are kept per team and never mutate the input", () => {
    const before = addUnattributedPass({}, "Chargers", "incomplete");
    const after = addUnattributedPass(before, "Chargers", "completion");
    const other = addUnattributedPass(after, "Raiders", "incomplete");
    assert.equal(before.Chargers.unattributedPassAttempts, 1);
    assert.equal(after.Chargers.unattributedPassAttempts, 2);
    assert.equal(other.Chargers.unattributedPassAttempts, 2);
    assert.equal(other.Raiders.unattributedIncompletions, 1);
});

test("non-pass play types are ignored by the unattributed bucket", () => {
    assert.deepEqual(addUnattributedPass({}, "Chargers", "sack"), {});
});

test("merging sums tallies across games for the same team", () => {
    const gameOne = addUnattributedPass({}, "Chargers", "incomplete");
    const gameTwo = addUnattributedPass(addUnattributedPass({}, "Chargers", "completion"), "Raiders", "incomplete");
    const merged = mergeUnattributedPasses(gameOne, gameTwo);
    assert.deepEqual(merged.Chargers, {
        unattributedPassAttempts: 2,
        unattributedCompletions: 1,
        unattributedIncompletions: 1,
    });
    assert.equal(merged.Raiders.unattributedPassAttempts, 1);
});

test("warning describes an unresolved completion with its jersey and team", () => {
    const warning = buildUnattributedPassWarning({
        playId: "abc",
        playType: "completion",
        side: "A",
        teamName: "Chargers",
        passerJersey: "12",
    });
    assert.equal(warning.code, UNATTRIBUTED_PASSER_WARNING);
    assert.equal(warning.playId, "abc");
    assert.equal(warning.side, "A");
    assert.equal(warning.passerJersey, "12");
    assert.match(warning.message, /completion by #12 for Chargers/);
});

test("warning handles a missing passer number", () => {
    const warning = buildUnattributedPassWarning({
        playType: "incomplete",
        side: "B",
        teamName: "Raiders",
        passerJersey: "",
    });
    assert.equal(warning.playId, null);
    assert.equal(warning.passerJersey, "");
    assert.match(warning.message, /\(no passer number\)/);
});
