const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeLeaderboardRows, parseSplitLeagues } = require("../src/lib/leaderboardRows.js");

const row = (over = {}) => ({
    playerId: "p1",
    playerName: "Laurence Morgan",
    teamName: "RawDawgs",
    atts: 10,
    yards: 100,
    legacy: false,
    ...over,
});

const perLeague = [
    { leagueName: "Holiday 2026", rows: [row()] },
    { leagueName: "Riverside", rows: [row({ atts: 5, yards: 40 })] },
];

test("merges a player-team across leagues into one row by default", () => {
    const out = mergeLeaderboardRows(perLeague);
    assert.equal(out.length, 1);
    assert.equal(out[0].atts, 15);
    assert.equal(out[0].yards, 140);
    assert.equal(out[0].leagueName, "Holiday 2026, Riverside");
});

test("splitLeagues keeps one row per league with only that league's numbers", () => {
    const out = mergeLeaderboardRows(perLeague, { splitLeagues: true });
    assert.equal(out.length, 2);
    assert.deepEqual(out.map((r) => [r.leagueName, r.atts, r.yards]), [
        ["Holiday 2026", 10, 100],
        ["Riverside", 5, 40],
    ]);
});

test("splitLeagues does not mutate the input rows", () => {
    const input = [{ leagueName: "A", rows: [row()] }];
    mergeLeaderboardRows(input, { splitLeagues: true });
    assert.equal(input[0].rows[0].leagueName, undefined);
});

test("same-named leagues stay separate when split", () => {
    const out = mergeLeaderboardRows(
        [
            { leagueName: "Sunday", rows: [row()] },
            { leagueName: "Sunday", rows: [row()] },
        ],
        { splitLeagues: true }
    );
    assert.equal(out.length, 2);
});

test("different teams of one player never merge", () => {
    const out = mergeLeaderboardRows([
        { leagueName: "A", rows: [row(), row({ teamName: "Mambas" })] },
    ]);
    assert.equal(out.length, 2);
});

test("skips rows rejected by the filter", () => {
    const out = mergeLeaderboardRows(perLeague, { skipRow: (r) => r.yards === 40 });
    assert.equal(out.length, 1);
    assert.equal(out[0].yards, 100);
    assert.equal(out[0].leagueName, "Holiday 2026");
});

test("legacy stays true only when every merged row is legacy", () => {
    const out = mergeLeaderboardRows([
        { leagueName: "A", rows: [row({ legacy: true })] },
        { leagueName: "B", rows: [row({ legacy: false })] },
    ]);
    assert.equal(out[0].legacy, false);
});

test("parseSplitLeagues accepts 1/true only", () => {
    assert.equal(parseSplitLeagues("1"), true);
    assert.equal(parseSplitLeagues("true"), true);
    assert.equal(parseSplitLeagues("0"), false);
    assert.equal(parseSplitLeagues(null), false);
});
