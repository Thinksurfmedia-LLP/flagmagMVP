// Soft-deleted docs still occupy unique indexes. The indexes (Player
// {user, organization, name}, League {organization, season, slug}) are not
// partial on deletedAt and their definitions stay as they are, so inserting a
// doc whose unique key matches a trashed doc fails with E11000.
//
// Before such an insert the caller clears the trashed duplicate:
//   - no linked records (plays, awards, roster slots, games...): hard-remove it,
//     nothing dangling is left behind;
//   - linked records exist: refuse with a 409 that points the admin to Trash,
//     so history is never orphaned or silently revived.
//
// CommonJS with no model imports so the decision logic runs under `node --test`
// (see tests/softDeletedDuplicate.test.js). Models are passed in by the caller.

const DUPLICATE_STATUS = 409;

class SoftDeletedDuplicateError extends Error {
    constructor(message) {
        super(message);
        this.name = "SoftDeletedDuplicateError";
        this.status = DUPLICATE_STATUS;
    }
}

// Filter that finds only trashed docs with the given unique key. Null/missing
// key values are kept as null so they match the index's null semantics.
function trashedDuplicateFilter(keys) {
    const filter = {};
    for (const [field, value] of Object.entries(keys)) {
        filter[field] = value ?? null;
    }
    return { ...filter, deletedAt: { $ne: null } };
}

// Pure decision: nothing to clear, purge the trashed duplicate, or refuse.
function decideSoftDeletedDuplicate({ hasDuplicate, blockerCount = 0, label }) {
    if (!hasDuplicate) return { action: "none" };
    if (blockerCount > 0) {
        return {
            action: "conflict",
            message: `A removed ${label} with the same details is still in the trash and has linked records. Restore it from Admin → Trash instead.`,
        };
    }
    return { action: "purge" };
}

// Clears the trashed duplicate of `keys` on `Model`. `countBlockers(id, session)`
// returns how many records still refer to the trashed doc. Throws
// SoftDeletedDuplicateError (status 409) when the duplicate must be kept.
// Returns { purged: boolean }.
async function clearSoftDeletedDuplicate({ Model, keys, label, countBlockers, session = null }) {
    const duplicate = await Model.findOne(trashedDuplicateFilter(keys))
        .setOptions({ withDeleted: true })
        .session(session)
        .select("_id")
        .lean();

    const blockerCount = duplicate ? await countBlockers(duplicate._id, session) : 0;
    const decision = decideSoftDeletedDuplicate({ hasDuplicate: Boolean(duplicate), blockerCount, label });

    if (decision.action === "conflict") throw new SoftDeletedDuplicateError(decision.message);
    if (decision.action === "none") return { purged: false };

    await Model.deleteOne({ _id: duplicate._id }).session(session);
    return { purged: true };
}

module.exports = {
    DUPLICATE_STATUS,
    SoftDeletedDuplicateError,
    trashedDuplicateFilter,
    decideSoftDeletedDuplicate,
    clearSoftDeletedDuplicate,
};
