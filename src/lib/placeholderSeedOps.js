// Bulk-write ops that seed an organization's placeholder teams. CommonJS with
// no model imports so the filter shape is unit-tested under `node --test`.
//
// Team.bulkWrite bypasses the soft-delete query hooks, so the filter says
// `deletedAt: null` explicitly. A trashed placeholder is not matched and is not
// revived by the seed; the seed never touches trashed docs.

function buildPlaceholderSeedOps(organizationId, names) {
    return names.map((name) => ({
        updateOne: {
            filter: { organization: organizationId, name, deletedAt: null },
            update: {
                $set: { isPlaceholder: true },
                $setOnInsert: {
                    name,
                    organization: organizationId,
                    logo: "",
                    description: "",
                    division: "",
                    coachName: "",
                    coachPhone: "",
                    location: {},
                    season: null,
                    league: null,
                    leagues: [],
                    players: [],
                },
            },
            upsert: true,
        },
    }));
}

module.exports = { buildPlaceholderSeedOps };
