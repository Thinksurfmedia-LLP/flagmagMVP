import Player from "@/models/Player";
import Team from "@/models/Team";
import Play from "@/models/Play";
import Award from "@/models/Award";
import ImportedStatLine from "@/models/ImportedStatLine";
import { FROZEN_PLAYER_FIELDS } from "@/lib/playerDeletion";
import { clearSoftDeletedDuplicate } from "@/lib/softDeletedDuplicate";

// Player {user, organization, name} is a unique index that soft-deleted players
// still occupy. Call this before creating or re-linking a player with that key.
// A trashed profile with no plays, awards, imported stats or roster slots is
// removed; one that still has any of them makes the call throw a 409.

async function countPlayerLinks(playerId, session) {
    const [plays, awards, imported, rosters] = await Promise.all([
        Play.countDocuments({ $or: FROZEN_PLAYER_FIELDS.map((f) => ({ [f]: playerId })) }).session(session),
        Award.countDocuments({ player: playerId }).session(session),
        ImportedStatLine.countDocuments({ player: playerId }).session(session),
        Team.countDocuments({ "players.player": playerId }).setOptions({ withDeleted: true }).session(session),
    ]);
    return plays + awards + imported + rosters;
}

export async function clearSoftDeletedPlayerDuplicate({ user = null, organization = null, name }, { session = null } = {}) {
    const trimmed = String(name ?? "").trim();
    if (!trimmed) return { purged: false };
    return clearSoftDeletedDuplicate({
        Model: Player,
        keys: { user, organization, name: trimmed },
        label: "player profile",
        countBlockers: countPlayerLinks,
        session,
    });
}

// Same as above, but a 409 (linked records) resolves to false instead of throwing,
// for bulk loops that should skip one row and carry on with the rest.
export async function tryClearSoftDeletedPlayerDuplicate(keys, options) {
    try {
        await clearSoftDeletedPlayerDuplicate(keys, options);
        return true;
    } catch (error) {
        if (error?.status === 409) return false;
        throw error;
    }
}
