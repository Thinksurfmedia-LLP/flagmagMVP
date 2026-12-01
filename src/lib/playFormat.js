// Pure display and sort helpers for flag pulls in the admin Game Plays tab.
// Mirrors which team the flag puller belongs to (see resolvePlayPlayerIds in
// lib/statsAggregation.js). CommonJS so `node --test` can load it directly.

// Plays where the flag pull belongs to the defending (other) team.
const FLAG_PULL_ON_OTHER_TEAM = new Set(["completion", "run"]);
// Plays where the flag pull belongs to the team with the ball (active team).
const FLAG_PULL_ON_ACTIVE_TEAM = new Set(["interception", "fumble"]);

const NO_SORT_VALUE = Number.MAX_SAFE_INTEGER;

function otherTeam(team) {
    return team === "A" ? "B" : "A";
}

/**
 * Which team the flag puller plays for, or null when the play type has none.
 * @param {string} type play type (completion, run, interception, fumble, ...)
 * @param {string} activeTeam "A" or "B"
 * @returns {"A"|"B"|null}
 */
function flagPullSide(type, activeTeam) {
    if (activeTeam !== "A" && activeTeam !== "B") return null;
    if (FLAG_PULL_ON_OTHER_TEAM.has(type)) return otherTeam(activeTeam);
    if (FLAG_PULL_ON_ACTIVE_TEAM.has(type)) return activeTeam;
    return null;
}

function normalizeJersey(value) {
    return String(value ?? "").trim();
}

/**
 * Find an active roster entry by jersey number.
 * @param {{ jerseyNumber?: number|string, playerName?: string }[]} players
 * @param {string} jersey
 */
function findRosterPlayerByJersey(players, jersey) {
    const wanted = normalizeJersey(jersey);
    if (!wanted || !Array.isArray(players)) return null;
    return players.find((p) => normalizeJersey(p?.jerseyNumber) === wanted) || null;
}

/**
 * Name of the frozen flag puller (play.flagPullPlayer), or "" when the play has
 * none or it cannot be resolved. Accepts a populated doc ({ name }) or a bare
 * id, looked up across both rosters. Jersey numbers get reused, so this frozen
 * identity wins over a jersey match whenever it is recorded.
 * @param {{ flagPullPlayer?: string|{ _id?: string, name?: string }|null }} play
 * @param {{ teamA?: object[], teamB?: object[] }} roster
 */
function frozenFlagPullName(play, roster) {
    const frozen = play?.flagPullPlayer;
    if (!frozen) return "";
    if (typeof frozen === "object" && typeof frozen.name === "string") return frozen.name;
    const id = String(frozen?._id ?? frozen);
    const match = [...(roster?.teamA || []), ...(roster?.teamB || [])]
        .find((p) => String(p?.playerId ?? "") === id);
    return match?.playerName || "";
}

/**
 * "#<jersey> <name>" for the play's flag puller, or "" when none was recorded.
 * A recorded frozen puller names the play. Otherwise the jersey is matched
 * against the active roster of the side the play type implies. The name is
 * omitted when it cannot be resolved.
 * @param {{ type: string, activeTeam: string, flagPull?: string, flagPullPlayer?: object|string|null }} play
 * @param {{ teamA?: object[], teamB?: object[] }} roster
 */
function flagPullLabel(play, roster) {
    const jersey = normalizeJersey(play?.flagPull);
    if (!jersey) return "";
    const frozenName = frozenFlagPullName(play, roster);
    if (frozenName) return `#${jersey} ${frozenName}`;
    if (play.flagPullPlayer) return `#${jersey}`;
    const side = flagPullSide(play.type, play.activeTeam);
    const players = side ? roster?.[side === "A" ? "teamA" : "teamB"] : null;
    const name = findRosterPlayerByJersey(players, jersey)?.playerName || "";
    return name ? `#${jersey} ${name}` : `#${jersey}`;
}

/**
 * Text appended to a play's description, e.g. "FP: #12 Jane Doe", or "".
 */
function formatFlagPull(play, roster) {
    const label = flagPullLabel(play, roster);
    return label ? `FP: ${label}` : "";
}

/**
 * Numeric sort key for the FP column. Plays with no flag pull sort last
 * (ascending); non-numeric jersey values also sort after numbered ones.
 */
function flagPullSortValue(play) {
    const jersey = normalizeJersey(play?.flagPull);
    if (!jersey) return NO_SORT_VALUE;
    const n = Number(jersey);
    return Number.isFinite(n) ? n : NO_SORT_VALUE;
}

/**
 * Comparator for the FP column. Blank (or non-numeric) flag pulls always sort
 * last, whichever direction is chosen; numbered jerseys sort by value.
 */
function compareFlagPull(a, b, direction) {
    const aVal = flagPullSortValue(a);
    const bVal = flagPullSortValue(b);
    const aBlank = aVal === NO_SORT_VALUE;
    const bBlank = bVal === NO_SORT_VALUE;
    if (aBlank || bBlank) return aBlank === bBlank ? 0 : aBlank ? 1 : -1;
    return direction === "desc" ? bVal - aVal : aVal - bVal;
}

module.exports = {
    flagPullSide,
    findRosterPlayerByJersey,
    flagPullLabel,
    formatFlagPull,
    flagPullSortValue,
    compareFlagPull,
};
