// Team rows for a player's game history: one line per team, league and season
// (lib/playerHistoryRows.js groups the games). Shared by the archive list, the
// merge dialog and their APIs. CommonJS so it runs under `node --test`.

/**
 * "Thursday (Chino)", or just the league name when it has no location.
 * @param {{ leagueName?: string, location?: string }} row
 * @returns {string}
 */
function leagueLabel(row) {
    const name = row?.leagueName || "";
    const location = row?.location || "";
    if (!location) return name;
    return name ? `${name} (${location})` : location;
}

/**
 * The fields the admin UI shows for one team row.
 * @param {{ teamName?: string, leagueName?: string, location?: string, seasonName?: string, gamesCount?: number }} row
 * @returns {{ teamName: string, league: string, seasonName: string, games: number }}
 */
function teamRowView(row) {
    return {
        teamName: row?.teamName || "Unknown team",
        league: leagueLabel(row),
        seasonName: row?.seasonName || "",
        games: row?.gamesCount || 0,
    };
}

/** Team rows shown under a search result before "+N more". */
const TEAM_ROW_PREVIEW_LIMIT = 5;

/**
 * The team rows to show under a search result, and how many are left out.
 * `serverMore` counts rows the API already dropped.
 * @param {Array<object> | undefined} rows
 * @param {number | undefined} serverMore
 * @param {number} [limit]
 * @returns {{ shown: Array<object>, more: number }}
 */
function capTeamRowLines(rows, serverMore, limit = TEAM_ROW_PREVIEW_LIMIT) {
    const all = rows || [];
    return { shown: all.slice(0, limit), more: Math.max(0, all.length - limit) + (serverMore || 0) };
}

module.exports = { leagueLabel, teamRowView, TEAM_ROW_PREVIEW_LIMIT, capTeamRowLines };
