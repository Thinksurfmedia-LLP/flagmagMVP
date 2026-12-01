import mongoose from "mongoose";
import { softDeletePlugin } from "../lib/softDelete.js";

const LeagueSchema = new mongoose.Schema(
    {
        organization: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Organization",
            required: true,
        },
        name: {
            type: String,
            required: [true, "League name is required"],
            trim: true,
        },
        slug: {
            type: String,
            required: true,
            lowercase: true,
            trim: true,
        },
        // Auto-derived by default: "active" when this league's season is its
        // organization's current default season, "past" otherwise — kept in
        // sync via syncLeagueTypesToDefaultSeason (src/lib/leagueSeasonSync.js)
        // whenever the org's default season changes. An organizer can still
        // pin a specific league's status manually (see typeOverridden below),
        // in which case that sync leaves it alone.
        type: {
            type: String,
            enum: ["active", "past"],
            default: "active",
        },
        // True once an organizer has manually chosen this league's Status
        // instead of letting it track the default season — same override
        // pattern as seasonOverridden/teamDepositOverridden below.
        typeOverridden: {
            type: Boolean,
            default: false,
        },
        leagueType: {
            type: String,
            enum: ["league", "playoffs"],
            default: "league",
        },
        // Whether placeholder teams (TBD, Winner, Losers, etc.) show up in
        // this league's team dropdown — opt-in per league instead of every
        // league showing them, since most regular-season leagues never need
        // a bracket placeholder.
        allowPlaceholderTeams: {
            type: Boolean,
            default: false,
        },
        category: {
            type: String,
            default: "",
        },
        location: {
            type: String,
            default: "",
        },
        locations: {
            type: [String],
            default: [],
        },
        season: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Season",
        },
        seasonOverridden: {
            type: Boolean,
            default: false,
        },
        startDate: {
            type: Date,
        },
        endDate: {
            type: Date,
        },
        time: {
            type: String,
            default: "",
        },
        image: {
            type: String,
            default: "",
        },
        // Whether this league is shown as a selectable option on the public
        // sign-up page — organizers opt in per league.
        showOnSignup: {
            type: Boolean,
            default: false,
        },
        // Player/free-agent fee the organizer must set for this league.
        playerFee: {
            type: Number,
            default: 0,
            min: 0,
        },
        // Team deposit. Defaults to playerFee x 4 whenever the organizer
        // hasn't explicitly set their own value (see teamDepositOverridden).
        teamDeposit: {
            type: Number,
            default: 0,
            min: 0,
        },
        // True once the organizer has typed a custom team deposit — keeps
        // the auto (playerFee x 4) calculation from clobbering it later.
        teamDepositOverridden: {
            type: Boolean,
            default: false,
        },
        // Flat team registration fee.
        teamFee: {
            type: Number,
            default: 0,
            min: 0,
        },
        divisions: [
            {
                name: { type: String },
                teams: [
                    {
                        name: { type: String },
                        logo: { type: String },
                        wins: { type: Number, default: 0 },
                        losses: { type: Number, default: 0 },
                        pct: { type: Number, default: 0 },
                        pf: { type: Number, default: 0 },
                        pa: { type: Number, default: 0 },
                        diff: { type: Number, default: 0 },
                    },
                ],
            },
        ],
        gameRecords: [
            {
                playerName: { type: String },
                playerImage: { type: String },
                seasonLabel: { type: String },
                statValue: { type: Number },
                statLabel: { type: String },
            },
        ],
    },
    {
        timestamps: true,
    }
);

// Uniqueness is per organization + season, not just organization — the
// same league name (e.g. "Chino") legitimately recurs every season, so the
// old {organization, slug} index rejected a brand new season's "Chino" as
// a duplicate of last season's. Season joins the key instead.
LeagueSchema.index({ organization: 1, season: 1, slug: 1 }, { unique: true });

LeagueSchema.plugin(softDeletePlugin);

function getLeagueModel() {
    if (mongoose.models.League) {
        const existing = mongoose.models.League;
        if (!existing.schema.paths.divisions || !existing.schema.paths.seasonOverridden || !existing.schema.paths.image || !existing.schema.paths.endDate || !existing.schema.paths.allowPlaceholderTeams || !existing.schema.paths.playerFee || !existing.schema.paths.typeOverridden) {
            delete mongoose.models.League;
            delete mongoose.connection.models?.League;
            return mongoose.model("League", LeagueSchema);
        }
        return existing;
    }
    return mongoose.model("League", LeagueSchema);
}

export default getLeagueModel();
