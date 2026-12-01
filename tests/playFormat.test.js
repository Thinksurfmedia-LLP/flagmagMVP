const test = require("node:test");
const assert = require("node:assert/strict");
const {
    flagPullSide,
    findRosterPlayerByJersey,
    flagPullLabel,
    formatFlagPull,
    flagPullSortValue,
    compareFlagPull,
} = require("../src/lib/playFormat");

const roster = {
    teamA: [
        { playerId: "a1", playerName: "Ann Alpha", jerseyNumber: 12 },
        { playerId: "a2", playerName: "Ben Alpha", jerseyNumber: "7" },
    ],
    teamB: [{ playerId: "b1", playerName: "Cal Beta", jerseyNumber: 12 }],
};

test("completion and run flag pulls belong to the other team", () => {
    assert.equal(flagPullSide("completion", "A"), "B");
    assert.equal(flagPullSide("run", "B"), "A");
});

test("interception and fumble flag pulls belong to the active team", () => {
    assert.equal(flagPullSide("interception", "A"), "A");
    assert.equal(flagPullSide("fumble", "B"), "B");
});

test("play types without a flag pull side return null", () => {
    assert.equal(flagPullSide("sack", "A"), null);
    assert.equal(flagPullSide("timeout", "A"), null);
});

test("invalid active team returns null", () => {
    assert.equal(flagPullSide("run", ""), null);
});

test("findRosterPlayerByJersey matches numeric and string jersey numbers", () => {
    assert.equal(findRosterPlayerByJersey(roster.teamA, "7").playerId, "a2");
    assert.equal(findRosterPlayerByJersey(roster.teamA, 12).playerId, "a1");
});

test("findRosterPlayerByJersey returns null for blank, unknown or missing lists", () => {
    assert.equal(findRosterPlayerByJersey(roster.teamA, ""), null);
    assert.equal(findRosterPlayerByJersey(roster.teamA, "99"), null);
    assert.equal(findRosterPlayerByJersey(undefined, "7"), null);
});

test("formatFlagPull names the other team's puller on a completion", () => {
    const play = { type: "completion", activeTeam: "A", flagPull: "12" };
    assert.equal(formatFlagPull(play, roster), "FP: #12 Cal Beta");
});

test("formatFlagPull names the active team's puller on an interception", () => {
    const play = { type: "interception", activeTeam: "A", flagPull: "12" };
    assert.equal(formatFlagPull(play, roster), "FP: #12 Ann Alpha");
});

test("formatFlagPull keeps the jersey when the puller is not on the active roster", () => {
    const play = { type: "run", activeTeam: "A", flagPull: "30" };
    assert.equal(formatFlagPull(play, roster), "FP: #30");
});

test("formatFlagPull returns empty string when no flag pull was recorded", () => {
    assert.equal(formatFlagPull({ type: "run", activeTeam: "A", flagPull: "" }, roster), "");
    assert.equal(formatFlagPull({ type: "sack", activeTeam: "A" }, roster), "");
});

test("flagPullLabel tolerates a missing roster", () => {
    assert.equal(flagPullLabel({ type: "run", activeTeam: "A", flagPull: "7" }, undefined), "#7");
});

test("flagPullSortValue sorts numerically and places blanks last", () => {
    const plays = [
        { flagPull: "10" },
        { flagPull: "" },
        { flagPull: "9" },
    ];
    const sorted = [...plays].sort((a, b) => flagPullSortValue(a) - flagPullSortValue(b));
    assert.deepEqual(sorted.map((p) => p.flagPull), ["9", "10", ""]);
});

test("flagPullLabel names the frozen puller even after the jersey was reused", () => {
    const play = {
        type: "run",
        activeTeam: "A",
        flagPull: "12",
        flagPullPlayer: { _id: "b9", name: "Dee Gamma" },
    };
    assert.equal(flagPullLabel(play, roster), "#12 Dee Gamma");
});

test("flagPullLabel resolves a bare frozen player id against both rosters", () => {
    const play = { type: "completion", activeTeam: "A", flagPull: "12", flagPullPlayer: "a1" };
    assert.equal(flagPullLabel(play, roster), "#12 Ann Alpha");
});

test("flagPullLabel prefers the frozen player over a jersey match on the roster", () => {
    // Jersey 12 on team B is Cal Beta, but the play froze Ann Alpha (team A).
    const play = { type: "interception", activeTeam: "A", flagPull: "12", flagPullPlayer: "a1" };
    assert.equal(flagPullLabel(play, roster), "#12 Ann Alpha");
});

test("flagPullLabel keeps the jersey only when the frozen player cannot be named", () => {
    // Frozen id is set but matches nobody on the current rosters: do not
    // fall back to a different player who now wears the same jersey.
    const play = { type: "completion", activeTeam: "A", flagPull: "12", flagPullPlayer: "zz" };
    assert.equal(flagPullLabel(play, roster), "#12");
});

test("flagPullLabel keeps the jersey when a populated frozen player is null", () => {
    const play = { type: "completion", activeTeam: "A", flagPull: "12", flagPullPlayer: null };
    assert.equal(flagPullLabel(play, roster), "#12 Cal Beta");
});

test("formatFlagPull uses the frozen puller name in the description", () => {
    const play = { type: "run", activeTeam: "A", flagPull: "12", flagPullPlayer: { _id: "b1", name: "Cal Beta" } };
    assert.equal(formatFlagPull(play, roster), "FP: #12 Cal Beta");
});

test("compareFlagPull keeps blank flag pulls last in both directions", () => {
    const plays = [{ flagPull: "" }, { flagPull: "10" }, { flagPull: "9" }];
    const asc = [...plays].sort((a, b) => compareFlagPull(a, b, "asc"));
    const desc = [...plays].sort((a, b) => compareFlagPull(a, b, "desc"));
    assert.deepEqual(asc.map((p) => p.flagPull), ["9", "10", ""]);
    assert.deepEqual(desc.map((p) => p.flagPull), ["10", "9", ""]);
});

test("compareFlagPull treats two blanks as equal", () => {
    assert.equal(compareFlagPull({ flagPull: "" }, { flagPull: null }, "desc"), 0);
});
