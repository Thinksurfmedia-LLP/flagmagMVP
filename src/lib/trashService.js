import mongoose from "mongoose";
import Player from "@/models/Player";
import Team from "@/models/Team";
import Game from "@/models/Game";
import League from "@/models/League";
import User from "@/models/User";
import { inTransaction } from "@/lib/teamJerseyGuard";
import { TRASH_PAGE_SIZE, cascadeRulesFor, trashDisplayName } from "@/lib/trashRules";

// Database side of the admin trash. Pure rules (types, cascade, labels) live
// in lib/trashRules.js. Every query opts into { withDeleted: true } because
// the soft-delete plugin hides deleted docs from normal reads.

const MODELS = { player: Player, team: Team, game: Game, league: League };
const SOFT_DELETE_QUERY = { withDeleted: true };
const TRASH_FILTER = { deletedAt: { $ne: null } };
const RESTORE_FIELDS = { deletedAt: null, deletedBy: null };

function toTrashItem(type, doc) {
    return {
        id: String(doc._id),
        type,
        name: trashDisplayName(type, doc),
        deletedAt: doc.deletedAt,
        deletedBy: doc.deletedBy?.name || doc.deletedBy?.email || null,
    };
}

export async function listTrash({ type, page }) {
    const Model = MODELS[type];
    const [docs, total] = await Promise.all([
        Model.find(TRASH_FILTER)
            .setOptions(SOFT_DELETE_QUERY)
            .sort({ deletedAt: -1, _id: -1 })
            .skip((page - 1) * TRASH_PAGE_SIZE)
            .limit(TRASH_PAGE_SIZE)
            .populate({ path: "deletedBy", select: "name email", model: User })
            .lean(),
        Model.countDocuments(TRASH_FILTER).setOptions(SOFT_DELETE_QUERY),
    ]);

    return {
        items: docs.map((doc) => toTrashItem(type, doc)),
        pagination: {
            page,
            pageSize: TRASH_PAGE_SIZE,
            total,
            totalPages: Math.max(1, Math.ceil(total / TRASH_PAGE_SIZE)),
        },
    };
}

// A game comes back only with its teams and league. Returns the refusal
// message for the first trashed parent, or null when the parents are active.
async function findTrashedGameParent(doc) {
    const teamIds = [doc.teamA?.teamId, doc.teamB?.teamId].filter(Boolean);
    const trashedTeam = teamIds.length
        ? await Team.findOne({ _id: { $in: teamIds }, ...TRASH_FILTER }).setOptions(SOFT_DELETE_QUERY).select("name").lean()
        : null;
    if (trashedTeam) return `Restore the team "${trashedTeam.name || "unnamed"}" first, then this game.`;

    const trashedLeague = doc.league
        ? await League.findOne({ _id: doc.league, ...TRASH_FILTER }).setOptions(SOFT_DELETE_QUERY).select("name").lean()
        : null;
    if (trashedLeague) return `Restore the league "${trashedLeague.name || "unnamed"}" first, then this game.`;
    return null;
}

async function findTrashedDoc(type, id) {
    return MODELS[type]
        .findOne({ _id: id, ...TRASH_FILTER })
        .setOptions(SOFT_DELETE_QUERY)
        .lean();
}

// Soft-deletes the live cascade children of a doc (see trashRules.js) in the
// caller's session, stamped with the parent's `now` so restoreTrashedDoc can
// match them. Already-trashed children keep their earlier deletedAt.
export async function softDeleteCascadeChildren(type, id, { by, session, now }) {
    const parentId = new mongoose.Types.ObjectId(String(id));
    for (const rule of cascadeRulesFor(type)) {
        await MODELS[rule.type].softDeleteMany(rule.filter(parentId), { by, session, now });
    }
}

// Restores one trashed doc plus its cascade children (see trashRules.js).
// Returns { ok: true, restored } or { ok: false, status, error }.
export async function restoreTrashedDoc({ type, id }) {
    const doc = await findTrashedDoc(type, id);
    if (!doc) return { ok: false, status: 404, error: "Item is not in the trash" };

    if (type === "game") {
        const parentConflict = await findTrashedGameParent(doc);
        if (parentConflict) return { ok: false, status: 409, error: parentConflict };
    }

    const objectId = new mongoose.Types.ObjectId(id);
    const batch = { deletedAt: doc.deletedAt, deletedBy: doc.deletedBy ?? null };

    return inTransaction(async (session) => {
        const own = await MODELS[type].updateOne(
            { _id: objectId, deletedAt: doc.deletedAt },
            { $set: RESTORE_FIELDS },
            { session, ...SOFT_DELETE_QUERY },
        );
        if (own.matchedCount === 0) {
            return { ok: false, status: 409, error: "Item was already restored" };
        }

        let restored = own.modifiedCount;
        for (const rule of cascadeRulesFor(type)) {
            const result = await MODELS[rule.type].updateMany(
                { ...rule.filter(objectId), ...batch },
                { $set: RESTORE_FIELDS },
                { session, ...SOFT_DELETE_QUERY },
            );
            restored += result.modifiedCount;
        }
        return { ok: true, restored };
    });
}
