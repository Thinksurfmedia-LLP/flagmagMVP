const test = require("node:test");
const assert = require("node:assert/strict");
const { leagueLabel, teamRowView } = require("../src/lib/playerTeamRows");

test("league label adds the location in brackets when there is one", () => {
    assert.equal(leagueLabel({ leagueName: "Thursday", location: "Chino" }), "Thursday (Chino)");
    assert.equal(leagueLabel({ leagueName: "Thursday", location: "" }), "Thursday");
    assert.equal(leagueLabel({ leagueName: "", location: "Chino" }), "Chino");
    assert.equal(leagueLabel(null), "");
});

test("team row view carries team, league, season and games", () => {
    const row = { teamName: "Darkside", leagueName: "Thursday", location: "Chino", seasonName: "Fall 2024", gamesCount: 3, gameIds: ["a"] };
    assert.deepEqual(teamRowView(row), { teamName: "Darkside", league: "Thursday (Chino)", seasonName: "Fall 2024", games: 3 });
});

test("team row view falls back to placeholders for missing fields", () => {
    assert.deepEqual(teamRowView({ teamName: "" }), { teamName: "Unknown team", league: "", seasonName: "", games: 0 });
});

const { capTeamRowLines, TEAM_ROW_PREVIEW_LIMIT } = require("../src/lib/playerTeamRows");

test("capTeamRowLines shows at most the preview limit and counts the rest", () => {
    assert.equal(TEAM_ROW_PREVIEW_LIMIT, 5);
    const rows = Array.from({ length: 7 }, (_, i) => ({ teamName: `T${i}` }));
    const { shown, more } = capTeamRowLines(rows, 0);
    assert.equal(shown.length, 5);
    assert.equal(more, 2);
});

test("capTeamRowLines adds the server's own overflow to the count", () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ teamName: `T${i}` }));
    assert.equal(capTeamRowLines(rows, 4).more, 1 + 4);
});

test("capTeamRowLines has nothing extra when all rows fit", () => {
    const rows = [{ teamName: "A" }, { teamName: "B" }];
    assert.deepEqual(capTeamRowLines(rows, 0), { shown: rows, more: 0 });
    assert.deepEqual(capTeamRowLines(undefined, undefined), { shown: [], more: 0 });
});
