// Pure rules for the admin trash (soft-deleted core docs). The database work
// lives in lib/trashService.js. CommonJS so it runs under `node --test` and
// can be shared with the admin client page.
//
// Cascade rule: restoring a doc also restores the core docs that were
// soft-deleted in the same operation, i.e. docs with the same deletedAt and
// deletedBy AND a link to the restored doc. Docs deleted at other times, or by
// someone else, stay in the trash so a restore never revives unrelated history.

const TRASH_TYPES = {
    player: { label: "Players" },
    team: { label: "Teams" },
    game: { label: "Games" },
    league: { label: "Leagues" },
};

const TRASH_PAGE_SIZE = 20;
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

// Child core docs soft-deleted with a parent and restored with it. Each filter
// receives the parent id. Deleting a team trashes its games (see
// api/teams/[id] DELETE). A league is NOT listed: its DELETE refuses while any
// team, schedule or game still references it, so no game is ever trashed with it.
const CASCADE_RULES = {
    player: [],
    game: [],
    team: [
        {
            type: "game",
            filter: (id) => ({ $or: [{ "teamA.teamId": id }, { "teamB.teamId": id }] }),
        },
    ],
    league: [],
};

function isTrashType(type) {
    return Object.prototype.hasOwnProperty.call(TRASH_TYPES, type);
}

function isObjectIdString(value) {
    return typeof value === "string" && OBJECT_ID_PATTERN.test(value);
}

// Page numbers below 1 or non-numeric values fall back to the first page.
function parsePage(raw) {
    const page = Number(raw);
    return Number.isInteger(page) && page >= 1 ? page : 1;
}

// Validates the GET query. Returns { ok, type, page } or { ok: false, error }.
function parseTrashQuery({ type = "player", page } = {}) {
    if (!isTrashType(type)) return { ok: false, error: "Unknown trash type" };
    return { ok: true, type, page: parsePage(page) };
}

// Validates the POST body. Returns { ok, type, id } or { ok: false, error }.
function parseRestoreRequest(body) {
    if (!body || typeof body !== "object") return { ok: false, error: "Request body is required" };
    const { type, id } = body;
    if (!isTrashType(type)) return { ok: false, error: "Unknown trash type" };
    if (!isObjectIdString(id)) return { ok: false, error: "A valid id is required" };
    return { ok: true, type, id };
}

function cascadeRulesFor(type) {
    return CASCADE_RULES[type] || [];
}

// Extra restore conditions the confirm dialog must state. A game is only
// restorable while its team(s) and league are active (enforced in trashService).
const RESTORE_PREREQUISITES = {
    game: "A game can only be restored while its teams and league are active.",
};

// Confirm dialog text for restoring `name` of `type`. Only types with cascade
// children mention restored children, and only the ones they actually have.
function restoreConfirmMessage(type, name) {
    const parts = [`Restore "${name}"?`];
    const childLabels = [...new Set(cascadeRulesFor(type).map((rule) => TRASH_TYPES[rule.type].label))];
    if (childLabels.length > 0) {
        parts.push(`${childLabels.join(" and ")} deleted with it will be restored too.`);
    }
    if (RESTORE_PREREQUISITES[type]) parts.push(RESTORE_PREREQUISITES[type]);
    return parts.join(" ");
}

// Page to show after a restore removed the last row of the current page:
// step back one page when there is one, so the list never opens on an empty page.
function pageAfterRestore(page, itemsOnPage) {
    return itemsOnPage <= 1 && page > 1 ? page - 1 : page;
}

// Human-readable name for a trash row. `doc` is a lean document.
function trashDisplayName(type, doc = {}) {
    if (type === "game") {
        return `${doc.teamA?.name || "TBD"} vs ${doc.teamB?.name || "TBD"}`;
    }
    return doc.name || "(unnamed)";
}

module.exports = {
    TRASH_TYPES,
    TRASH_PAGE_SIZE,
    CASCADE_RULES,
    isTrashType,
    parseTrashQuery,
    parseRestoreRequest,
    cascadeRulesFor,
    restoreConfirmMessage,
    pageAfterRestore,
    trashDisplayName,
};
