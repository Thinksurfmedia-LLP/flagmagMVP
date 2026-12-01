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
