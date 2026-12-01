// Soft-delete for core entities (Player, Team, Game, League).
//
// A soft-deleted doc keeps its data and is hidden from every read/update query
// unless the query opts in with { withDeleted: true }. Aggregations are
// filtered by a leading $match stage and take the same option via
// .option({ withDeleted: true }).
//
// The pure helpers below are CommonJS with relative requires only so they run
// under `node --test` without the Next.js resolver (see tests/softDelete.test.js).

const mongoose = require("mongoose");

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

// Query operations that must not see soft-deleted docs. Hard-delete operations
// (deleteOne/deleteMany/findOneAndDelete) are intentionally not hooked.
const LIVE_QUERY_OPERATIONS = ["find", "findOne", "findOneAndUpdate", "countDocuments", "updateMany", "updateOne", "distinct"];

function includesDeleted(options) {
    return Boolean(options?.withDeleted);
}

// Returns a new filter with { deletedAt: null } added. A caller that already
// filters on deletedAt (restore, undo) keeps its own condition.
function withLiveFilter(filter = {}, options = {}) {
    if (includesDeleted(options)) return filter;
    if (Object.prototype.hasOwnProperty.call(filter, "deletedAt")) return filter;
    return { ...filter, deletedAt: null };
}

// Leading $match stage for aggregate pipelines, or null when deleted docs are wanted.
function liveMatchStage(options = {}) {
    return includesDeleted(options) ? null : { $match: { deletedAt: null } };
}

function toActorId(by) {
    if (by instanceof mongoose.Types.ObjectId) return by;
    if (typeof by === "string" && OBJECT_ID_PATTERN.test(by)) return new mongoose.Types.ObjectId(by);
    return null;
}

// The fields written when a doc is soft-deleted. `by` is the acting user; a
// missing or malformed id is stored as null rather than rejected.
function softDeleteFields(by = null, now = new Date()) {
    return { deletedAt: now, deletedBy: toActorId(by) };
}

// Query middleware and aggregate hooks mutate the query object in place; they
// must not leak the non-schema withDeleted option to the driver.
function stripWithDeleted(target) {
    if (target.options) delete target.options.withDeleted;
}

function applyLiveFilter() {
    // Read the flag before stripping: getOptions() returns the live options object.
    const withDeleted = includesDeleted(this.getOptions());
    stripWithDeleted(this);
    if (withDeleted) return;
    this.setQuery(withLiveFilter(this.getFilter(), {}));
}

function applyLiveAggregateStage() {
    const stage = liveMatchStage(this.options);
    stripWithDeleted(this);
    if (stage) this.pipeline().unshift(stage);
}

function softDeletePlugin(schema) {
    schema.add({
        deletedAt: { type: Date, default: null, index: true },
        deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    });

    schema.pre(LIVE_QUERY_OPERATIONS, applyLiveFilter);
    schema.pre("aggregate", applyLiveAggregateStage);

    // Sets deletedAt/deletedBy on every doc matching `filter` that is still live.
    // `now` lets a parent and its cascade children share one deletedAt, so a
    // restore of the parent brings back exactly the children deleted with it.
    schema.statics.softDeleteMany = function softDeleteMany(filter, { by = null, session, now } = {}) {
        return this.updateMany(filter, { $set: softDeleteFields(by, now) }, { session });
    };

    schema.methods.softDelete = async function softDelete(by = null, { session } = {}) {
        const fields = softDeleteFields(by);
        await this.constructor.updateOne({ _id: this._id }, { $set: fields }, { session, withDeleted: true });
        this.deletedAt = fields.deletedAt;
        this.deletedBy = fields.deletedBy;
        return this;
    };

    schema.methods.restore = async function restore({ session } = {}) {
        const fields = { deletedAt: null, deletedBy: null };
        await this.constructor.updateOne({ _id: this._id }, { $set: fields }, { session, withDeleted: true });
        this.deletedAt = null;
        this.deletedBy = null;
        return this;
    };
}

module.exports = {
    softDeletePlugin,
    includesDeleted,
    withLiveFilter,
    liveMatchStage,
    softDeleteFields,
    LIVE_QUERY_OPERATIONS,
};
