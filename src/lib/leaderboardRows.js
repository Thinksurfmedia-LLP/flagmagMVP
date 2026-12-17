// Pure row-merging for the season leaderboard
// (GET /api/organizations/[slug]/seasons/leaderboard). CommonJS and
// dependency-free so it runs under `node --test`.

const IDENTITY_KEYS = new Set(["playerId", "playerName", "playerPhoto", "teamName"]);

/** ?splitLeagues=1 (or "true") asks for one row per league instead of merged rows. */
function parseSplitLeagues(value) {
    return value === "1" || value === "true";
}

/**
 * Combines each league's stat rows into leaderboard rows.
 *
 * Default: a player-team seen in several leagues becomes ONE row whose numbers
 * are summed and whose leagueName lists every league ("A, B").
 * splitLeagues: every league keeps its own row with only that league's
 * numbers and a single leagueName.
 *
 * Derived fields (%, rating, ...) are NOT recomputed here — callers do that on
 * the returned rows. Input rows are never mutated.
 *
 * @param {Array<{ leagueName?: string, rows: object[] }>} perLeague
 * @param {{ splitLeagues?: boolean, skipRow?: (row: object) => boolean }} [options]
 * @returns {object[]}
 */
function mergeLeaderboardRows(perLeague, { splitLeagues = false, skipRow } = {}) {
    const merged = new Map();
    const leagueNames = new Map();

    perLeague.forEach(({ leagueName = "", rows }, leagueIdx) => {
        for (const row of rows) {
            if (skipRow && skipRow(row)) continue;
            const base = `${row.playerId}|||${row.teamName}`;
            // The index keeps same-named leagues apart when splitting.
            const id = splitLeagues ? `${base}|||${leagueIdx}` : base;

            if (!leagueNames.has(id)) leagueNames.set(id, new Set());
            if (leagueName) leagueNames.get(id).add(leagueName);

            const existing = merged.get(id);
            if (!existing) {
                merged.set(id, { ...row });
                continue;
            }
            for (const key of Object.keys(row)) {
                if (IDENTITY_KEYS.has(key)) continue;
                if (typeof row[key] === "number") {
                    existing[key] = (existing[key] || 0) + row[key];
                }
            }
            existing.legacy = Boolean(existing.legacy && row.legacy);
        }
    });

    return [...merged].map(([id, row]) => ({
        ...row,
        leagueName: [...leagueNames.get(id)].join(", "),
    }));
}

module.exports = { mergeLeaderboardRows, parseSplitLeagues };
