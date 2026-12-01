const test = require("node:test");
const assert = require("node:assert/strict");
const {
    UNATTRIBUTED_TEAM,
    teamForPlayField,
    lineAppearance,
    gameStatAppearance,
    playAppearance,
    describeLeague,
    buildPlayerRows,
    summarizeHistory,
} = require("../src/lib/playerHistoryRows");

const id = (n) => String(n).padStart(24, "0");
const game = (league, teamA, teamB) => ({ league: id(league), teamA: { name: teamA }, teamB: { name: teamB } });
const fall = { leagueName: "Thursday", location: "Chino", seasonName: "Fall 2024" };
const leagues = new Map([[id(10), fall], [id(11), { leagueName: "Sunday", location: "", seasonName: "Fall 2024" }]]);

test("one player on two teams in the same league gets one row per team", () => {
    const g1 = game(10, "Darkside", "Inferno");
    const g2 = game(10, "Inferno", "Darkside");
    const appearances = [
        lineAppearance({ player: id(1), game: id(101), league: id(10), side: "A" }, g1),
        lineAppearance({ player: id(1), game: id(102), league: id(10), side: "A" }, g2),
        lineAppearance({ player: id(1), game: id(103), league: id(10), side: "A" }, g1),
    ];
    const rows = buildPlayerRows(appearances, leagues).get(id(1));
    const summary = summarizeHistory(rows, 60);
    assert.equal(summary.games, 3);
    assert.deepEqual(summary.rows.map((r) => [r.teamName, r.gamesCount]), [["Darkside", 2], ["Inferno", 1]]);
    assert.deepEqual(summary.rows[0].gameIds, [id(101), id(103)]);
    assert.equal(summary.rows[0].leagueName, "Thursday");
    assert.equal(summary.rows[0].location, "Chino");
    assert.equal(summary.rows[0].seasonName, "Fall 2024");
    assert.equal(summary.latest.teamName, "Inferno");
});

test("GameStat-only games are attributed to the stat's teamName", () => {
    const g = game(10, "Darkside", "Inferno");
    const appearances = [gameStatAppearance({ player: id(2), game: id(201), teamName: "Inferno" }, g)];
    const rows = buildPlayerRows(appearances, leagues).get(id(2));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].teamName, "Inferno");
    assert.equal(rows[0].leagueName, "Thursday");
    assert.deepEqual(rows[0].gameIds, [id(201)]);
});

test("Play-only games resolve offense from the play and defense from the other side", () => {
    const g = game(10, "Darkside", "Inferno");
    const offense = { field: "passerPlayer", activeTeam: "A", teamName: "Darkside" };
    const defense = { field: "defenderPlayer", activeTeam: "A", teamName: "Darkside" };
    assert.equal(teamForPlayField(offense, g), "Darkside");
    assert.equal(teamForPlayField(defense, g), "Inferno");
    assert.equal(teamForPlayField({ field: "rusherPlayer", activeTeam: "B", teamName: "" }, g), "Inferno");

    const appearances = [
        playAppearance({ player: id(3), game: id(301), ...offense }, g),
        playAppearance({ player: id(3), game: id(302), ...defense }, g),
    ];
    const summary = summarizeHistory(buildPlayerRows(appearances, leagues).get(id(3)), 60);
    assert.deepEqual(summary.rows.map((r) => [r.teamName, r.gameIds]), [["Darkside", [id(301)]], ["Inferno", [id(302)]]]);
});

test("Play-only games with no resolvable team land in an Unattributed row", () => {
    const orphan = playAppearance({ player: id(4), game: id(401), field: "defenderPlayer", activeTeam: "", teamName: "" }, null);
    const summary = summarizeHistory(buildPlayerRows([orphan], leagues).get(id(4)), 60);
    assert.equal(summary.rows.length, 1);
    assert.equal(summary.rows[0].teamName, UNATTRIBUTED_TEAM);
    assert.equal(summary.rows[0].leagueName, "");
    assert.equal(summary.games, 1);
});

test("a game found in several sources is counted once, using the most specific team", () => {
    const g = game(10, "Darkside", "Inferno");
    const appearances = [
        playAppearance({ player: id(5), game: id(501), field: "receiverPlayer", activeTeam: "B", teamName: "Inferno" }, g),
        gameStatAppearance({ player: id(5), game: id(501), teamName: "Darkside" }, g),
        lineAppearance({ player: id(5), game: id(501), league: id(10), side: "A" }, g),
        gameStatAppearance({ player: id(5), game: id(501), teamName: "Darkside" }, g),
    ];
    const summary = summarizeHistory(buildPlayerRows(appearances, leagues).get(id(5)), 60);
    assert.equal(summary.games, 1);
    assert.deepEqual(summary.rows.map((r) => [r.teamName, r.gamesCount, r.gameIds]), [["Darkside", 1, [id(501)]]]);
});

test("a play-only game with no team still takes its league from the game", () => {
    const g = game(11, "", "");
    const appearances = [
        playAppearance({ player: id(6), game: id(601), field: "passerPlayer", activeTeam: "A", teamName: "" }, g),
        gameStatAppearance({ player: id(6), game: id(601), teamName: "" }, g),
    ];
    const rows = buildPlayerRows(appearances, leagues).get(id(6));
    assert.equal(rows[0].teamName, UNATTRIBUTED_TEAM);
    assert.equal(rows[0].leagueName, "Sunday");
});

test("describeLeague joins locations when location is empty", () => {
    assert.equal(describeLeague({ name: "L", location: "", locations: ["Chino", "Ontario"], season: { name: "Fall 2024" } }).location, "Chino, Ontario");
    assert.equal(describeLeague({ name: "L", location: "Chino", locations: ["Ontario"] }).location, "Chino");
    assert.deepEqual(describeLeague(null), { leagueName: "", location: "", seasonName: "" });
});

test("summarizeHistory caps rows and reports how many were left out", () => {
    const rows = [1, 2, 3].map((n) => ({ teamName: `T${n}`, leagueName: "", seasonName: "", gamesCount: 1, gameIds: [] }));
    const summary = summarizeHistory(rows, 2);
    assert.equal(summary.rows.length, 2);
    assert.equal(summary.more, 1);
    assert.equal(summary.games, 3);
});

test("summarizeHistory of no rows is empty", () => {
    assert.deepEqual(summarizeHistory([], 60), { games: 0, rows: [], more: 0, latest: null });
});

test("Unattributed rows sort after every attributed row, even in a later season", () => {
    const later = { leagueName: "Thursday", location: "Chino", seasonName: "Winter 2025" };
    const lg = new Map([[id(10), fall], [id(12), later]]);
    const appearances = [
        playAppearance({ player: id(5), game: id(501), field: "passerPlayer", activeTeam: "A", teamName: "" }, { league: id(12), teamA: { name: "" }, teamB: { name: "" } }),
        gameStatAppearance({ player: id(5), game: id(502), teamName: "Darkside" }, game(10, "Darkside", "Inferno")),
    ];
    const rows = buildPlayerRows(appearances, lg).get(id(5));
    const summary = summarizeHistory(rows, 60);
    assert.equal(summary.rows[summary.rows.length - 1].teamName, UNATTRIBUTED_TEAM);
    assert.equal(summary.latest.teamName, "Darkside");
});

test("latest is null when a player has only Unattributed games", () => {
    const appearances = [
        playAppearance({ player: id(6), game: id(601), field: "passerPlayer", activeTeam: "A", teamName: "" }, { league: id(10), teamA: { name: "" }, teamB: { name: "" } }),
    ];
    const summary = summarizeHistory(buildPlayerRows(appearances, leagues).get(id(6)), 60);
    assert.equal(summary.games, 1);
    assert.equal(summary.latest, null);
});
