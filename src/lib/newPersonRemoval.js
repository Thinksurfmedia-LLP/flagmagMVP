import mongoose from "mongoose";
import Player from "@/models/Player";
import Team from "@/models/Team";
import Play from "@/models/Play";
import Award from "@/models/Award";
import GameStat from "@/models/GameStat";
import ImportedStatLine from "@/models/ImportedStatLine";
import PlayerMerge from "@/models/PlayerMerge";
import { FROZEN_PLAYER_FIELDS } from "@/lib/playerDeletion";
import { newPersonBlocker } from "@/lib/playerIdentity";

const LEGACY_REGISTRY = "legacyimports";

/**
 * Everything that would be orphaned if this player were deleted.
 * @param {mongoose.Types.ObjectId} pid
 */
async function referenceCounts(pid) {
    const [statLines, gameStats, plays, awards, rosters, merges, registry] = await Promise.all([
        ImportedStatLine.countDocuments({ player: pid }),
        GameStat.countDocuments({ player: pid }),
        Play.countDocuments({ $or: FROZEN_PLAYER_FIELDS.map((field) => ({ [field]: pid })) }),
        Award.countDocuments({ player: pid }),
        Team.countDocuments({ $or: [{ "players.player": pid }, { "retiredNumbers.player": pid }] }),
        PlayerMerge.countDocuments({ $or: [{ target: pid }, { "sources.player._id": pid }] }),
        mongoose.connection.collection(LEGACY_REGISTRY).countDocuments({ entity: "player", docId: pid }),
    ]);
    return { statLines, gameStats, plays, awards, rosters, merges, registry };
}

/**
 * Delete a person created by "Create new person" that was never used. Refuses
 * when anything points at them: a login, stats, games, awards, a roster spot
 * or a merge. Those refusals keep merged history from being orphaned.
 * @param {string} playerId
 * @returns {Promise<{ ok: true } | { ok: false, status: number, error: string }>}
 */
export async function removeNewPerson(playerId) {
    const pid = new mongoose.Types.ObjectId(String(playerId));
    const player = await Player.findById(pid).select("user").lean();
    if (!player) return { ok: false, status: 404, error: "Player not found" };

    const blocker = newPersonBlocker({ user: player.user, counts: await referenceCounts(pid) });
    if (blocker) return { ok: false, status: 409, error: blocker };

    // Matching on user: null too, so a login linked since the check still blocks.
    const result = await Player.deleteOne({ _id: pid, user: null });
    if (result.deletedCount !== 1) return { ok: false, status: 409, error: "This player was changed, so they weren't removed" };
    return { ok: true };
}
