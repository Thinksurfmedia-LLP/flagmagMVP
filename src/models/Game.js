import mongoose from "mongoose";
import { softDeletePlugin } from "../lib/softDelete.js";

const GameSchema = new mongoose.Schema(
    {
        league: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "League",
            required: true,
        },
        date: {
            type: Date,
            required: true,
        },
        time: {
            type: String,
            default: "",
        },
        // teamA/teamB.teamId is the authoritative link to the Team; name/logo
        // are a denormalized snapshot. Team names are NOT unique per org (a
        // "Trojans" can exist in two leagues), so never resolve a game's team
        // by name alone — see src/lib/gameTeamResolution.js. Writers set it
        // via withResolvedTeamIds() in src/lib/gameTeams.js.
        teamA: {
            teamId: { type: mongoose.Schema.Types.ObjectId, ref: "Team", default: null },
            name: { type: String, required: true },
            logo: { type: String, default: "" },
            score: { type: Number, default: null },
        },
        teamB: {
            teamId: { type: mongoose.Schema.Types.ObjectId, ref: "Team", default: null },
            name: { type: String, required: true },
            logo: { type: String, default: "" },
            score: { type: Number, default: null },
        },
        // Snapshot of the placeholder team (e.g. "TBD", "Winner of D1 Semi") that
        // teamA/teamB held before a real team was assigned. Set once, at the moment
        // of resolution, so the fixture can be reverted later without losing which
        // placeholder it originally was. Cleared once reverted.
        originalTeamA: {
            teamId: { type: mongoose.Schema.Types.ObjectId, ref: "Team", default: null },
            name: { type: String, default: "" },
            logo: { type: String, default: "" },
        },
        originalTeamB: {
            teamId: { type: mongoose.Schema.Types.ObjectId, ref: "Team", default: null },
            name: { type: String, default: "" },
            logo: { type: String, default: "" },
        },
        // Set when a team forfeits and the organizer schedules a live "No
        // Stats Game" against a stand-in opponent so the real team's players
        // still get game reps. `noStatsSide` marks which side (A or B) is
        // occupied by the stand-in — permanent once set. `noStatsOriginalTeam`
        // snapshots the real (forfeiting) team that side belongs to, so it
        // can be restored — with its score forced back to 0 — when the game
        // is completed, so the schedule still shows who actually forfeited.
        // This is separate from originalTeamA/B above, which serves the
        // unrelated placeholder-team (TBD/Winner) resolution flow.
        noStatsSide: {
            type: String,
            enum: ["A", "B", null],
            default: null,
        },
        noStatsOriginalTeam: {
            teamId: { type: mongoose.Schema.Types.ObjectId, ref: "Team", default: null },
            name: { type: String, default: "" },
            logo: { type: String, default: "" },
        },
        // The game itself stays a normal, visible fixture — it still shows up
        // in the schedule/weekly games table, and clicking into it still
        // shows the real live plays/score/box score. This flag is ONLY
        // checked by season/league aggregate views (computeSeasonStats in
        // statsAggregation.js, standings/route.js, game-stats/page.js) so
        // that NEITHER team's win/loss/points nor any player's stats count
        // toward anything league- or season-wide — permanent once set, same
        // as noStatsSide.
        noStatsBothSides: {
            type: Boolean,
            default: false,
        },
        location: {
            type: String,
            default: "",
        },
        status: {
            type: String,
            enum: ["upcoming", "in_progress", "completed", "cancelled"],
            default: "upcoming",
        },
        gameType: {
            type: String,
            enum: ["main", "practice"],
            default: "main",
        },
        sectionName: {
            type: String,
            default: "",
        },
        currentHalf: { type: String, enum: ["1st", "2nd"], default: "1st" },
        firstHalfCompleted: { type: Boolean, default: false },
        halfOneScoreA: { type: Number, default: 0 },
        halfOneScoreB: { type: Number, default: 0 },
    },
    {
        timestamps: true,
    }
);

GameSchema.index({ league: 1, date: 1 });
GameSchema.index({ "teamA.teamId": 1 });
GameSchema.index({ "teamB.teamId": 1 });

/**
 * Safety guard: prevent any code path from accidentally wiping game scores to null.
 *
 * Root cause history: the schedule PUT handler previously replaced the entire
 * teamA/teamB subdocument (including score: null) on every save — meaning any
 * admin action like renaming a week would silently zero-out all game scores.
 * The route has been fixed, but this middleware is a belt-and-suspenders defence
 * that makes score-wipes impossible at the database driver level.
 *
 * Legitimate score resets MUST use the dedicated score endpoint or the mobile app.
 */
function stripNullScores(update) {
    if (!update) return;
    // Direct dot-notation:  { "teamA.score": null }
    if (update["teamA.score"] === null) delete update["teamA.score"];
    if (update["teamB.score"] === null) delete update["teamB.score"];
    // Nested object replacement:  { teamA: { score: null } }  ← the original bug
    if (update.teamA?.score === null) delete update.teamA.score;
    if (update.teamB?.score === null) delete update.teamB.score;
    // Via $set operator:  { $set: { "teamA.score": null } }
    if (update.$set) {
        if (update.$set["teamA.score"] === null) delete update.$set["teamA.score"];
        if (update.$set["teamB.score"] === null) delete update.$set["teamB.score"];
        if (update.$set.teamA?.score === null) delete update.$set.teamA.score;
        if (update.$set.teamB?.score === null) delete update.$set.teamB.score;
    }
}

GameSchema.pre(["findOneAndUpdate", "updateOne", "updateMany"], function () {
    stripNullScores(this.getUpdate());
});

/**
 * A team's score stays null (the schema default) until it first scores, so a
 * team shut out in a finished game was stored as null and every consumer
 * rendered a blank instead of 0. Once a game is completed, an unset score
 * means 0 — fill it in on every write path that completes a game.
 */
const isCompletingUpdate = (update) => update?.status === "completed" || update?.$set?.status === "completed";

GameSchema.pre("save", function () {
    if (this.status !== "completed") return;
    if (this.teamA && this.teamA.score == null) this.teamA.score = 0;
    if (this.teamB && this.teamB.score == null) this.teamB.score = 0;
});

GameSchema.post(["findOneAndUpdate", "updateOne", "updateMany"], async function (doc) {
    if (!isCompletingUpdate(this.getUpdate())) return;
    const filter = { ...this.getFilter(), status: "completed" };
    await Promise.all([
        this.model.updateMany({ ...filter, "teamA.score": null }, { $set: { "teamA.score": 0 } }),
        this.model.updateMany({ ...filter, "teamB.score": null }, { $set: { "teamB.score": 0 } }),
    ]);
    // findOneAndUpdate returns the document as written above — keep the
    // caller's copy consistent with what's now stored.
    if (doc?.teamA && doc.teamA.score == null) doc.teamA.score = 0;
    if (doc?.teamB && doc.teamB.score == null) doc.teamB.score = 0;
});

GameSchema.plugin(softDeletePlugin);

function getGameModel() {
    if (mongoose.models.Game) {
        const existing = mongoose.models.Game;
        if (!existing.schema.path("teamA.teamId") || !existing.schema.path("originalTeamA.name") || !existing.schema.path("originalTeamB.name") || !existing.schema.path("noStatsSide") || !existing.schema.path("noStatsBothSides")) {
            delete mongoose.models.Game;
            return mongoose.model("Game", GameSchema);
        }
        return existing;
    }
    return mongoose.model("Game", GameSchema);
}

export default getGameModel();
