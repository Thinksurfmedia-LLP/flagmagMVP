import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import Game from "@/models/Game";
import League from "@/models/League";
import { requireAdmin, requireAdminOrStatistician, hasRole, getUserOrganizationIds } from "@/lib/apiAuth";
import Schedule from "@/models/Schedule";
import Team from "@/models/Team";
import Play from "@/models/Play";
import GameStat from "@/models/GameStat";
import ImportedStatLine from "@/models/ImportedStatLine";
import { isPlaceholderTeamName } from "@/lib/placeholderTeams";
import { MIN_PLAYERS_TO_START, findStartBlockers } from "@/lib/gameStartRules";
import { inTransaction } from "@/lib/teamJerseyGuard";
import { hasGameHistory, summarizeGameHistory } from "@/lib/scheduleHistory";
import { enrichGamesWithTeams, resolveTeamIdsByName, withResolvedTeamIds } from "@/lib/gameTeams";

// GET single game
export async function GET(request, { params }) {
    try {
        await dbConnect();
        const { gameId } = await params;
        const game = await Game.findById(gameId).lean();
        if (!game) {
            return NextResponse.json({ success: false, error: "Game not found" }, { status: 404 });
        }
        // Current team logos (and playoff seeds), same as the schedule
        // listings — the stored logo is only a snapshot from creation time.
        const league = await League.findById(game.league).select("organization leagueType").lean();
        const [data] = league?.organization
            ? await enrichGamesWithTeams([game], league.organization, { isPlayoffs: () => league.leagueType === "playoffs" })
            : [game];
        return NextResponse.json({ success: true, data }, { status: 200 });
    } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}

// UPDATE game (admin/organizer/statistician)
export async function PUT(request, { params }) {
    try {
        const auth = await requireAdminOrStatistician();
        if (!auth.authorized) return auth.response;

        await dbConnect();
        const { gameId } = await params;
        const rawBody = await request.json();

        const existing = await Game.findById(gameId).select("league teamA teamB originalTeamA originalTeamB").lean();

        // Any team assignment in this update gets its teamId derived
        // server-side from (league, name), so the game stays linked to the
        // right team even when another league has a same-named one. Sides
        // whose name didn't change keep their existing link (rename-safe).
        const body = await withResolvedTeamIds(rawBody, rawBody.league || existing?.league, existing);

        // The forfeiting team being swapped out for a stand-in keeps its link.
        if (body.noStatsOriginalTeam && ["A", "B"].includes(body.noStatsSide)) {
            body.noStatsOriginalTeam = {
                ...body.noStatsOriginalTeam,
                teamId: existing?.[`team${body.noStatsSide}`]?.teamId || null,
            };
        }

        // Validate against league start date
        if (body.date) {
            const leagueId = body.league || existing?.league;
            if (leagueId) {
                const league = await League.findById(leagueId).select("startDate").lean();
                if (league?.startDate) {
                    const gameDate = new Date(body.date);
                    const startDate = new Date(league.startDate);
                    gameDate.setHours(0, 0, 0, 0);
                    startDate.setHours(0, 0, 0, 0);
                    if (gameDate < startDate) {
                        return NextResponse.json(
                            { success: false, error: `Game date cannot be before the league start date (${startDate.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })})` },
                            { status: 400 }
                        );
                    }
                }
            }
        }

        const league = existing?.league
            ? await League.findById(existing.league).select("organization").lean()
            : null;
        // The Team occupying a game side: by teamId; games from before
        // teamId existed fall back to a league-scoped name match (or an org
        // placeholder team) — two unrelated real teams can share a name
        // across different leagues.
        const findSideTeam = (side) => {
            if (!side?.name && !side?.teamId) return null;
            return (side.teamId
                ? Team.findById(side.teamId)
                : Team.findOne({
                    name: side.name,
                    organization: league?.organization,
                    $or: [{ "leagues.league": existing.league }, { isPlaceholder: true }],
                })
            ).select("name players isPlaceholder").lean();
        };
        // Placeholder detection goes by Team.isPlaceholder — org placeholder
        // names like "D1 Championship" don't match the name heuristic.
        const isPlaceholderSide = (side, team) => Boolean(team?.isPlaceholder) || isPlaceholderTeamName(side?.name);

        const sideA = body.teamA?.name ? body.teamA : existing?.teamA;
        const sideB = body.teamB?.name ? body.teamB : existing?.teamB;
        const needsSideTeams = league?.organization && (body.status === "in_progress" || body.teamA?.name || body.teamB?.name);
        const [teamADoc, teamBDoc, existingTeamADoc, existingTeamBDoc] = needsSideTeams
            ? await Promise.all([findSideTeam(sideA), findSideTeam(sideB), findSideTeam(existing.teamA), findSideTeam(existing.teamB)])
            : [null, null, null, null];

        // Block starting a match while either side is still a placeholder
        // (bracket slot, not a real team), or when either team has fewer than
        // MIN_PLAYERS_TO_START active players — scores/stats recorded against
        // an empty roster are meaningless (the "Rampage vs Iron Hawks" case).
        if (body.status === "in_progress" && league?.organization) {
            const { placeholders, shortRosters } = findStartBlockers(sideA, teamADoc, sideB, teamBDoc);
            if (placeholders.length > 0) {
                return NextResponse.json(
                    {
                        success: false,
                        error: `Can't start this match — ${placeholders.join(" and ")} ${placeholders.length > 1 ? "are placeholders" : "is a placeholder"}. Select real teams first.`,
                    },
                    { status: 400 }
                );
            }
            if (shortRosters.length > 0) {
                return NextResponse.json(
                    {
                        success: false,
                        error: `Can't start this match — ${shortRosters.join(" and ")} ${shortRosters.length > 1 ? "need" : "needs"} at least ${MIN_PLAYERS_TO_START} active players on the roster.`,
                    },
                    { status: 400 }
                );
            }
        }

        // Snapshot the placeholder team (e.g. "TBD") the first time it's resolved to a
        // real team, so the fixture can be reverted later via /reset-fixture.
        if (existing) {
            const resolvingA = body.teamA?.name && isPlaceholderSide(existing.teamA, existingTeamADoc) && !isPlaceholderSide(body.teamA, teamADoc) && !existing.originalTeamA?.name;
            const resolvingB = body.teamB?.name && isPlaceholderSide(existing.teamB, existingTeamBDoc) && !isPlaceholderSide(body.teamB, teamBDoc) && !existing.originalTeamB?.name;
            if (resolvingA || resolvingB) {
                // Placeholder ids scoped to this game's league/org — a bare
                // name lookup could pick another organization's "TBD".
                const placeholderIds = await resolveTeamIdsByName(existing.league, [
                    resolvingA && !existing.teamA?.teamId ? existing.teamA.name : null,
                    resolvingB && !existing.teamB?.teamId ? existing.teamB.name : null,
                ]);
                if (resolvingA) {
                    body.originalTeamA = {
                        teamId: existing.teamA.teamId || placeholderIds.get(existing.teamA.name) || null,
                        name: existing.teamA.name,
                        logo: existing.teamA.logo || "",
                    };
                }
                if (resolvingB) {
                    body.originalTeamB = {
                        teamId: existing.teamB.teamId || placeholderIds.get(existing.teamB.name) || null,
                        name: existing.teamB.name,
                        logo: existing.teamB.logo || "",
                    };
                }
            }
        }

        const game = await Game.findByIdAndUpdate(gameId, body, { new: true, runValidators: true });
        if (!game) {
            return NextResponse.json({ success: false, error: "Game not found" }, { status: 404 });
        }

        // Sync back to Schedule
        try {
            // Games written before teamId existed fall back to a
            // league-scoped name lookup.
            const legacyIds = await resolveTeamIdsByName(game.league, [
                game.teamA?.teamId ? null : game.teamA?.name,
                game.teamB?.teamId ? null : game.teamB?.name,
            ]);
            const teamAId = game.teamA?.teamId || legacyIds.get(game.teamA?.name) || null;
            const teamBId = game.teamB?.teamId || legacyIds.get(game.teamB?.name) || null;

            let field = "";
            if (game.location) {
                const dashIdx = game.location.indexOf(" - ");
                if (dashIdx > -1) {
                    field = game.location.substring(dashIdx + 3);
                }
            }

            const gameDateStr = game.date instanceof Date ? game.date.toISOString().split("T")[0] : new Date(game.date).toISOString().split("T")[0];

            await Schedule.updateMany(
                { "weeks.games.gameRef": game._id },
                {
                    $set: {
                        "weeks.$[w].games.$[g].date": gameDateStr,
                        "weeks.$[w].games.$[g].time": game.time || "",
                        "weeks.$[w].games.$[g].field": field,
                        "weeks.$[w].games.$[g].team1": teamAId,
                        "weeks.$[w].games.$[g].team2": teamBId
                    }
                },
                {
                    arrayFilters: [
                        { "w.games.gameRef": game._id },
                        { "g.gameRef": game._id }
                    ]
                }
            );
        } catch (syncError) {
            console.error("Failed to sync game update to schedule:", syncError);
        }

        return NextResponse.json({ success: true, data: game }, { status: 200 });
    } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}

// "is completed and has 12 recorded plays" — what makes a game worth protecting.
function describeGameState(status, plays) {
    return [
        status === "completed" && "is completed",
        status === "in_progress" && "is in progress",
        plays > 0 && `has ${plays} recorded play${plays === 1 ? "" : "s"}`,
    ].filter(Boolean).join(" and ");
}

// DELETE game (admin/organizer only)
//
// Organizers may only delete games in their own organizations. A game that
// has been played (completed / in progress) or has recorded plays is refused
// with 409 HAS_GAME_HISTORY unless the caller confirms with
// ?confirmDeleteHistory=true — deleting it erases its score, plays and stats.
export async function DELETE(request, { params }) {
    try {
        const auth = await requireAdmin();
        if (!auth.authorized) return auth.response;

        await dbConnect();
        const { gameId } = await params;
        const game = await Game.findById(gameId).select("league status").lean();
        if (!game) {
            return NextResponse.json({ success: false, error: "Game not found" }, { status: 404 });
        }

        if (!hasRole(auth.user, "admin")) {
            const orgIds = await getUserOrganizationIds(auth.user);
            const league = await League.findById(game.league).select("organization").lean();
            if (!league || !orgIds.has(String(league.organization))) {
                return NextResponse.json(
                    { success: false, error: "You can only delete games within your organization" },
                    { status: 403 }
                );
            }
        }

        const plays = await Play.countDocuments({ game: game._id });
        const history = summarizeGameHistory(game.status, plays);
        const confirmedHistory = new URL(request.url).searchParams.get("confirmDeleteHistory") === "true";
        if (hasGameHistory(history) && !confirmedHistory) {
            return NextResponse.json(
                {
                    success: false,
                    code: "HAS_GAME_HISTORY",
                    error: `This game ${describeGameState(game.status, plays)}. Deleting it permanently erases its score and stats.`,
                    ...history,
                },
                { status: 409 }
            );
        }

        // One transaction so a failure can't leave a half-deleted game.
        // Dependent plays/box-score data go with it — leaving them behind
        // creates dangling refs that silently survive (see Denstar audit:
        // 614 orphaned plays DB-wide from prior deletes that skipped this).
        await inTransaction(async (session) => {
            await Play.deleteMany({ game: game._id }, { session });
            await GameStat.deleteMany({ game: game._id }, { session });
            await ImportedStatLine.deleteMany({ game: game._id }, { session });
            await Game.softDeleteMany({ _id: game._id }, { by: auth.user.id, session });
            // Remove the game entry from any schedule that references it
            await Schedule.updateMany(
                { "weeks.games.gameRef": game._id },
                { $pull: { "weeks.$[].games": { gameRef: game._id } } },
                { session }
            );
        });

        return NextResponse.json({ success: true, message: "Game deleted" }, { status: 200 });
    } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}
