const test = require("node:test");
const assert = require("node:assert/strict");
const {
    trashedDuplicateFilter,
    decideSoftDeletedDuplicate,
    clearSoftDeletedDuplicate,
    SoftDeletedDuplicateError,
} = require("../src/lib/softDeletedDuplicate.js");

// Minimal chainable stand-in for a Mongoose model: records calls, returns a
// fixed duplicate from findOne and counts deletes.
function fakeModel(duplicate) {
    const calls = { filter: null, deleted: [], options: null };
    const chain = (value) => ({
        setOptions(options) { calls.options = options; return this; },
        session() { return this; },
        select() { return this; },
        lean: async () => value,
    });
    return {
        calls,
        findOne(filter) { calls.filter = filter; return chain(duplicate); },
        deleteOne(filter) {
            calls.deleted.push(filter);
            return { session: async () => ({ deletedCount: 1 }) };
        },
    };
}

test("trashedDuplicateFilter matches only trashed docs with the same key", () => {
    const filter = trashedDuplicateFilter({ user: "u1", organization: "o1", name: "Ace" });
    assert.deepEqual(filter, { user: "u1", organization: "o1", name: "Ace", deletedAt: { $ne: null } });
});

test("trashedDuplicateFilter turns missing key values into null", () => {
    const filter = trashedDuplicateFilter({ user: undefined, organization: null, name: "Ace" });
    assert.equal(filter.user, null);
    assert.equal(filter.organization, null);
});

test("decide returns none when no trashed duplicate exists", () => {
    assert.deepEqual(decideSoftDeletedDuplicate({ hasDuplicate: false, label: "x" }), { action: "none" });
});

test("decide purges a trashed duplicate with no linked records", () => {
    assert.deepEqual(decideSoftDeletedDuplicate({ hasDuplicate: true, blockerCount: 0, label: "x" }), { action: "purge" });
});

test("decide refuses when the trashed duplicate still has linked records", () => {
    const decision = decideSoftDeletedDuplicate({ hasDuplicate: true, blockerCount: 3, label: "player profile" });
    assert.equal(decision.action, "conflict");
    assert.match(decision.message, /player profile/);
    assert.match(decision.message, /Admin → Trash/);
});

test("clearSoftDeletedDuplicate hard-removes an unlinked trashed duplicate", async () => {
    const Model = fakeModel({ _id: "d1" });
    const result = await clearSoftDeletedDuplicate({
        Model,
        keys: { user: "u1", name: "Ace" },
        label: "x",
        countBlockers: async () => 0,
    });
    assert.deepEqual(result, { purged: true });
    assert.deepEqual(Model.calls.deleted, [{ _id: "d1" }]);
    assert.deepEqual(Model.calls.options, { withDeleted: true });
});

test("clearSoftDeletedDuplicate throws a 409 and deletes nothing when linked", async () => {
    const Model = fakeModel({ _id: "d1" });
    await assert.rejects(
        clearSoftDeletedDuplicate({
            Model,
            keys: { user: "u1", name: "Ace" },
            label: "x",
            countBlockers: async () => 2,
        }),
        (error) => error instanceof SoftDeletedDuplicateError && error.status === 409,
    );
    assert.deepEqual(Model.calls.deleted, []);
});

test("clearSoftDeletedDuplicate does nothing when there is no trashed duplicate", async () => {
    const Model = fakeModel(null);
    let counted = false;
    const result = await clearSoftDeletedDuplicate({
        Model,
        keys: { user: "u1", name: "Ace" },
        label: "x",
        countBlockers: async () => { counted = true; return 0; },
    });
    assert.deepEqual(result, { purged: false });
    assert.equal(counted, false);
    assert.deepEqual(Model.calls.deleted, []);
});
