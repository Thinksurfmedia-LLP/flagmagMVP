import mongoose from "mongoose";
import { softDeletePlugin } from "../lib/softDelete.js";

const PlayerSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
        },
        status: {
            type: String,
            enum: ["free_agent", "player"],
            default: "free_agent",
        },
        isActive: {
            type: Boolean,
            default: true,
        },
        organization: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Organization",
            default: null,
        },
        // The division/league this free agent asked to be drafted into at
        // signup time — recorded intent only, same as Team.requestedLeague.
        // Doesn't place them on any roster by itself; an organizer/team
        // still has to actually pick them up.
        requestedLeague: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "League",
            default: null,
        },
        name: {
            type: String,
            required: [true, "Player name is required"],
            trim: true,
        },
        // Denormalized from the signup form so contact info survives even
        // when this player has no linked User (guest free-agent checkout —
        // see lib/registration/fromPayment.js). Kept in sync with `user`'s
        // own email/phone when a user IS linked, but never required.
        email: {
            type: String,
            trim: true,
            lowercase: true,
            default: "",
        },
        phone: {
            type: String,
            trim: true,
            default: "",
        },
        photo: {
            type: String,
            default: "",
        },
        bannerImage: {
            type: String,
            default: "",
        },
        rating: {
            type: Number,
            default: 0,
            min: 0,
            max: 5,
        },
        memberCount: {
            type: Number,
            default: 0,
        },
        joinYear: {
            type: Number,
        },
        location: {
            type: String,
            default: "",
        },
        // Street address, collected on the public free-agent signup form.
        // Not shown on the public profile — kept for organizer contact use.
        address: {
            type: String,
            default: "",
        },
        about: {
            type: String,
            default: "",
        },
        locationsDescription: {
            type: String,
            default: "",
        },
        socialLinks: {
            facebook: { type: String, default: "" },
            instagram: { type: String, default: "" },
            youtube: { type: String, default: "" },
        },
        // Imported from the old XFlag site (scripts/legacy/import-season.mjs):
        // a historical player with old stats and no login. While not on a
        // current roster they're listed under Admin → Archive Players instead
        // of Free Agents — they never signed up as free agents.
        legacyArchive: {
            type: Boolean,
            default: false,
        },
        presentTeam: {
            name: { type: String, default: "" },
            logo: { type: String, default: "" },
        },
        overallRating: {
            type: Number,
            default: 0,
        },
        defenseRating: {
            type: Number,
            default: 0,
        },
        quarterbackRating: {
            type: Number,
            default: 0,
        },
        wideReceiverRating: {
            type: Number,
            default: 0,
        },
        stats: {
            totalKills: { type: Number, default: 0 },
            totalDeaths: { type: Number, default: 0 },
            totalAssists: { type: Number, default: 0 },
            totalWins: { type: Number, default: 0 },
        },
        seasonProgress: {
            current: { type: Number, default: 0 },
            max: { type: Number, default: 100 },
        },
        offenseStats: [
            {
                label: { type: String },
                value: { type: String },
            },
        ],
        defenseStats: [
            {
                label: { type: String },
                value: { type: String },
            },
        ],
        specialStats: [
            {
                label: { type: String },
                value: { type: String },
            },
        ],
        teams: [
            {
                name: { type: String },
                logo: { type: String },
                record: { type: String },
                pf: { type: Number, default: 0 },
                pa: { type: Number, default: 0 },
                diff: { type: Number, default: 0 },
                season: { type: String },
            },
        ],
    },
    {
        timestamps: true,
    }
);

// One login can hold more than one free-agent profile in the same org (a
// parent registering multiple kids under their own email/account) — the
// constraint is against re-importing/re-adding the exact same person twice,
// not against a second sibling. Old index was {user,organization} alone;
// see the migration note in getPlayerModel below.
PlayerSchema.index({ user: 1, organization: 1, name: 1 }, { unique: true, sparse: true });
// Paginated free-agent list: GET /api/free-agents filters by org + status
// and sorts newest first.
PlayerSchema.index({ organization: 1, status: 1, createdAt: -1 });
// Free Agents (legacyArchive: false) vs Archive Players (true).
PlayerSchema.index({ organization: 1, status: 1, legacyArchive: 1, name: 1 });

PlayerSchema.plugin(softDeletePlugin);

function getPlayerModel() {
    const existing = mongoose.models.Player;
    // Dev HMR can keep a stale compiled model around after a field is added
    // here — same failure mode Team.js guards against. Rebuild rather than
    // silently dropping writes to a field the cached model doesn't know about.
    if (existing && (!existing.schema.path("address") || !existing.schema.path("requestedLeague") || !existing.schema.path("email") || !existing.schema.path("legacyArchive"))) {
        delete mongoose.models.Player;
    }
    return mongoose.models.Player || mongoose.model("Player", PlayerSchema);
}

export default getPlayerModel();
