// Pure helpers for pass attempts (completions and incompletions) whose passer
// jersey did not resolve to a roster player. These attempts are never dropped:
// they are counted into a per-team "unattributed" tally so team passing totals
// stay complete, and each one is reported as a warning so an organizer can fix
// the play. CommonJS + dependency-free so it runs under `node --test`.

const UNATTRIBUTED_PASSER_WARNING = "unattributed-passer";
const ATTRIBUTABLE_PASS_TYPES = ["completion", "incomplete"];

function isUnattributablePassType(playType) {
    return ATTRIBUTABLE_PASS_TYPES.includes(playType);
}

function emptyUnattributedTally() {
    return { unattributedPassAttempts: 0, unattributedCompletions: 0, unattributedIncompletions: 0 };
}

/**
 * Returns a new { [teamName]: tally } map with one unresolved pass added to
 * the given team. Only completions and incompletions are counted as attempts.
 */
function addUnattributedPass(byTeam, teamName, playType) {
    if (!isUnattributablePassType(playType)) return byTeam;
    const prev = byTeam[teamName] || emptyUnattributedTally();
    const isCompletion = playType === "completion";
    return {
        ...byTeam,
        [teamName]: {
            unattributedPassAttempts: prev.unattributedPassAttempts + 1,
            unattributedCompletions: prev.unattributedCompletions + (isCompletion ? 1 : 0),
            unattributedIncompletions: prev.unattributedIncompletions + (isCompletion ? 0 : 1),
        },
    };
}

/** Sums two { [teamName]: tally } maps into a new one (used across games). */
function mergeUnattributedPasses(base, extra) {
    const merged = { ...base };
    for (const [teamName, tally] of Object.entries(extra)) {
        const prev = merged[teamName] || emptyUnattributedTally();
        merged[teamName] = {
            unattributedPassAttempts: prev.unattributedPassAttempts + tally.unattributedPassAttempts,
            unattributedCompletions: prev.unattributedCompletions + tally.unattributedCompletions,
            unattributedIncompletions: prev.unattributedIncompletions + tally.unattributedIncompletions,
        };
    }
    return merged;
}

/** Warning describing one pass whose passer could not be matched to the roster. */
function buildUnattributedPassWarning({ playId, playType, side, teamName, passerJersey }) {
    const jersey = passerJersey ? `#${passerJersey}` : "(no passer number)";
    return {
        code: UNATTRIBUTED_PASSER_WARNING,
        playId: playId || null,
        playType,
        side,
        teamName,
        passerJersey: passerJersey || "",
        message: `${playType} by ${jersey} for ${teamName} doesn't match a roster player. It is counted in team passing totals only.`,
    };
}

module.exports = {
    UNATTRIBUTED_PASSER_WARNING,
    isUnattributablePassType,
    emptyUnattributedTally,
    addUnattributedPass,
    mergeUnattributedPasses,
    buildUnattributedPassWarning,
};
