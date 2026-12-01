import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import dbConnect from "@/lib/dbConnect";
import Player from "@/models/Player";
import User from "@/models/User";
import Organization from "@/models/Organization";
import { requireAnyPermission, hasRole } from "@/lib/apiAuth";
import { reconcileOrgPlayerStatuses } from "@/lib/playerRosterSync";
import { runAfterResponseThrottled } from "@/lib/backgroundTask";
import { containsRegex } from "@/lib/searchRegex";
import { softDeleteFields } from "@/lib/softDelete";
import { clearSoftDeletedPlayerDuplicate, tryClearSoftDeletedPlayerDuplicate } from "@/lib/playerDuplicates";
import { validateFreeAgentFields, validatePassword } from "@/lib/freeAgentValidation";

async function getOrgIdForOrganizer(authUser) {
    if (authUser.organization?.id) return authUser.organization.id;
    const userDoc =
        (await User.findById(authUser.id).select("organization roleOrganizations").lean()) ||
        (await User.findOne({ email: authUser.email }).select("organization roleOrganizations").lean());
        
    if (userDoc?.roleOrganizations?.organizer) {
        const orgs = userDoc.roleOrganizations.organizer;
        if (Array.isArray(orgs) && orgs.length > 0) return String(orgs[0]);
        if (typeof orgs === "string") return String(orgs);
    }
    
    return userDoc?.organization ? String(userDoc.organization) : null;
}

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

function parsePositiveInt(value, fallback) {
    const n = Number.parseInt(value, 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}

// Account-less free-agent Player docs that a free-agent user could be the
// owner of (same name, same org). Only names that actually belong to a
// free-agent user are fetched — the legacy import added ~54k account-less
// historical players, and loading all of them on every pass took seconds.
// Imported historical players are never "orphans": they carry years of old
// stats, and treating one as a duplicate would delete or hijack it the day a
// new free agent signs up with the same name.
async function findLinkableOrphans(freeAgentUsers, userOrgIds) {
    const names = [...new Set(freeAgentUsers.map((u) => u.name).filter(Boolean))];
    if (names.length === 0) return [];
    const candidates = await Player.find({ user: null, status: "free_agent", organization: { $in: userOrgIds }, name: { $in: names } })
        .select("_id name organization")
        .lean();
    if (candidates.length === 0) return [];
    const imported = await mongoose.connection.db.collection("legacyimports")
        .find({ entity: "player", docId: { $in: candidates.map((c) => c._id) } })
        .project({ docId: 1 })
        .toArray();
    const importedIds = new Set(imported.map((r) => String(r.docId)));
    return candidates.filter((c) => !importedIds.has(String(c._id)));
}

// Sync: ensure every user with free_agent role has a Player document.
// Scoped to one organization when orgId is given (organizers) so a single
// org's page load doesn't walk every free agent in the system.
async function syncFreeAgentUsers(orgId) {
    const userFilter = orgId
        ? { roles: "free_agent", organization: orgId }
        : { roles: "free_agent", organization: { $ne: null } };
    const freeAgentUsers = await User.find(userFilter)
        .select("_id name email phone organization")
        .lean();

    if (freeAgentUsers.length === 0) return;

    const userIds = freeAgentUsers.map(u => u._id);
    const userOrgIds = [...new Set(freeAgentUsers.map(u => String(u.organization)))];

    const existingPlayers = await Player.find({ user: { $in: userIds } }).select("user").lean();
    const existingUserIds = new Set(existingPlayers.map(p => String(p.user)));

    const orphans = await findLinkableOrphans(freeAgentUsers, userOrgIds);
    const orphanMap = new Map();
    for (const o of orphans) {
        const key = `${o.name}|${o.organization}`;
        if (!orphanMap.has(key)) orphanMap.set(key, []);
        orphanMap.get(key).push(o._id);
    }

    const bulkOps = [];

    for (const u of freeAgentUsers) {
        const key = `${u.name}|${u.organization}`;
        const userOrphans = orphanMap.get(key) || [];
        const playerKeys = { user: u._id, organization: u.organization, name: u.name };

        if (existingUserIds.has(String(u._id))) {
            for (const orphanId of userOrphans) {
                bulkOps.push({ updateOne: { filter: { _id: orphanId, deletedAt: null }, update: { $set: softDeleteFields() } } });
            }
        } else if (userOrphans.length > 0) {
            if (!(await tryClearSoftDeletedPlayerDuplicate(playerKeys))) continue;
            bulkOps.push({ updateOne: { filter: { _id: userOrphans[0] }, update: { $set: { user: u._id } } } });
            for (let i = 1; i < userOrphans.length; i++) {
                bulkOps.push({ updateOne: { filter: { _id: userOrphans[i], deletedAt: null }, update: { $set: softDeleteFields() } } });
            }
        } else {
            if (!(await tryClearSoftDeletedPlayerDuplicate(playerKeys))) continue;
            bulkOps.push({
                insertOne: { document: { user: u._id, name: u.name, organization: u.organization, status: "free_agent" } }
            });
        }
    }

    if (bulkOps.length > 0) {
        await Player.bulkWrite(bulkOps, { ordered: false }).catch(() => {});
    }
}

// Self-heal: correct any Player whose status/presentTeam has drifted
// out of sync with actual team roster membership (see teams route
// syncAssignedPlayers). Prevents a rostered player from also showing
// up here as an available free agent. Every roster write path already
// reconciles the players it touches, so this is only a safety net.
async function healFreeAgentData(orgId) {
    await syncFreeAgentUsers(orgId);
    await reconcileOrgPlayerStatuses(orgId);
}

// The heal pass takes ~10s on a large org, so it runs after the response is
// sent, at most once per org per HEAL_INTERVAL_MS (see backgroundTask.js).
const HEAL_INTERVAL_MS = 5 * 60 * 1000;

function scheduleHeal(orgId) {
    runAfterResponseThrottled(`free-agents-heal:${orgId || "all"}`, HEAL_INTERVAL_MS, () => healFreeAgentData(orgId));
}

// Search matches the player's name, email (own or linked account's), and —
// for admins, who see every org — the organization name.
async function buildSearchClause(searchRe, includeOrgName) {
    const [matchedUserIds, matchedOrgIds] = await Promise.all([
        User.distinct("_id", { email: searchRe }),
        includeOrgName ? Organization.distinct("_id", { name: searchRe }) : [],
    ]);
    const or = [{ name: searchRe }, { email: searchRe }];
    if (matchedUserIds.length > 0) or.push({ user: { $in: matchedUserIds } });
    if (matchedOrgIds.length > 0) or.push({ organization: { $in: matchedOrgIds } });
    return { $or: or };
}

// GET free agents (paginated: ?page=1&limit=50&search=...)
export async function GET(request) {
    const auth = await requireAnyPermission([
        "manage_players",
        "player_view",
        "player_create",
        "player_update",
    ]);
    if (!auth.authorized) return auth.response;

    try {
        await dbConnect();
        const { searchParams } = new URL(request.url);
        const search = searchParams.get("search");
        const page = parsePositiveInt(searchParams.get("page"), 1);
        const limit = Math.min(parsePositiveInt(searchParams.get("limit"), DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);

        const isOrganizer = hasRole(auth.user, "organizer");
        let orgId = null;
        if (isOrganizer) {
            orgId = await getOrgIdForOrganizer(auth.user);
            if (!orgId) {
                return NextResponse.json({ success: false, error: "Organizer is not assigned to an organization" }, { status: 400 });
            }
        }

        const searchRe = containsRegex(search);

        // Only the initial unfiltered load kicks off a heal, not every page
        // flip / keystroke.
        if (page === 1 && !searchRe) scheduleHeal(orgId);

        // Old-site imported players live under Archive Players
        // (GET /api/players/archive), not here.
        const filter = { status: "free_agent", legacyArchive: { $ne: true } };
        if (orgId) filter.organization = orgId;
        if (searchRe) Object.assign(filter, await buildSearchClause(searchRe, !isOrganizer));

        const [total, freeAgents] = await Promise.all([
            Player.countDocuments(filter),
            Player.find(filter)
                .populate("user", "name email phone")
                .populate("organization", "name slug")
                .sort({ createdAt: -1, _id: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .lean(),
        ]);

        // Ensure email/phone are available even if populate didn't resolve
        const missingUserRefs = freeAgents.filter(fa => !fa.user);
        const unpopulatedUserRefs = freeAgents.filter(fa => fa.user && !fa.user.email);
        
        const bulkUserOps = [];
        
        if (missingUserRefs.length > 0) {
            const names = missingUserRefs.map(fa => fa.name);
            const orgs = missingUserRefs.map(fa => fa.organization?._id || fa.organization);
            const matchedUsers = await User.find({ name: { $in: names }, organization: { $in: orgs }, roles: "free_agent" }).select("name email phone organization").lean();
            
            for (const fa of missingUserRefs) {
                const faOrg = String(fa.organization?._id || fa.organization);
                const userDoc = matchedUsers.find(u => u.name === fa.name && String(u.organization) === faOrg);
                if (userDoc) {
                    if (!(await tryClearSoftDeletedPlayerDuplicate({ user: userDoc._id, organization: faOrg, name: fa.name }))) continue;
                    fa.user = userDoc;
                    bulkUserOps.push({ updateOne: { filter: { _id: fa._id }, update: { $set: { user: userDoc._id } } } });
                }
            }
        }
        
        if (unpopulatedUserRefs.length > 0) {
            const userIds = unpopulatedUserRefs.map(fa => fa.user._id || fa.user);
            const matchedUsers = await User.find({ _id: { $in: userIds } }).select("name email phone").lean();
            const userMap = new Map(matchedUsers.map(u => [String(u._id), u]));
            
            for (const fa of unpopulatedUserRefs) {
                const uid = String(fa.user._id || fa.user);
                if (userMap.has(uid)) {
                    fa.user = userMap.get(uid);
                }
            }
        }

        if (bulkUserOps.length > 0) {
            await Player.bulkWrite(bulkUserOps, { ordered: false }).catch((e) => {
                const writeErrors = e.writeErrors || [];
                for (const err of writeErrors) {
                    if (err.code === 11000) {
                        Player.softDeleteMany({ _id: bulkUserOps[err.index].updateOne.filter._id }).catch(() => {});
                    }
                }
            });
        }

        return NextResponse.json({
            success: true,
            data: freeAgents,
            meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
        });
    } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}

// CREATE free agent (promote existing user or create new user)
export async function POST(request) {
    const auth = await requireAnyPermission([
        "manage_players",
        "player_create",
    ]);
    if (!auth.authorized) return auth.response;

    try {
        await dbConnect();
        let body = await request.json();

        // Determine organization
        let organizationId;
        if (hasRole(auth.user, "organizer")) {
            organizationId = await getOrgIdForOrganizer(auth.user);
            if (!organizationId) {
                return NextResponse.json({ success: false, error: "Organizer is not assigned to an organization" }, { status: 400 });
            }
        } else {
            organizationId = body.organization;
            if (!organizationId) {
                return NextResponse.json({ success: false, error: "Organization is required" }, { status: 400 });
            }
        }

        let userId;
        // The account holder's own name (e.g. a parent's login) is not
        // necessarily who this Player profile is FOR — a parent registering
        // multiple kids under one login gives a different name per kid.
        // Falls back to the account name only when no name was submitted.
        let playerName;

        if (body.userId) {
            // Promote existing user
            const user = await User.findById(body.userId).select("name role roles").lean();
            if (!user) {
                return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });
            }

            userId = user._id;
            playerName = (body.name || user.name).trim();

            // One login can hold more than one free-agent profile in the same
            // org (siblings) — only block re-adding the exact same profile.
            const existing = await Player.findOne({ user: userId, organization: organizationId, name: playerName });
            if (existing) {
                return NextResponse.json(
                    { success: false, error: `${playerName} is already registered as a free agent for this organization` },
                    { status: 409 }
                );
            }

            // Update user role to free_agent if currently viewer
            if (user.role === "viewer") {
                await User.updateOne(
                    { _id: userId },
                    { $set: { role: "free_agent" }, $addToSet: { roles: "free_agent" } }
                );
                await User.updateOne({ _id: userId }, { $pull: { roles: "viewer" } });
            }
        } else {
            // Create new user
            const { values, errors } = validateFreeAgentFields(body, { requireEmail: true });
            const passwordError = validatePassword(body.password);
            const firstError = Object.values(errors)[0] || passwordError;
            if (firstError) {
                return NextResponse.json({ success: false, error: firstError, fieldErrors: { ...errors, ...(passwordError && { password: passwordError }) } }, { status: 400 });
            }
            body = { ...body, ...values };

            const existingUser = await User.findOne({ email: body.email.toLowerCase().trim() });
            if (existingUser) {
                userId = existingUser._id;
                playerName = body.name.trim();

                // Same login, different kid — only block re-adding the same
                // profile twice, not a sibling under the same account.
                const existingPlayer = await Player.findOne({ user: userId, organization: organizationId, name: playerName });
                if (existingPlayer) {
                    return NextResponse.json(
                        { success: false, error: `${playerName} is already registered as a free agent for this organization` },
                        { status: 409 }
                    );
                }

                if (existingUser.role === "viewer") {
                    await User.updateOne(
                        { _id: userId },
                        {
                            $set: {
                                role: "free_agent",
                                organization: organizationId,
                                [`roleOrganizations.free_agent`]: [organizationId],
                            },
                            $addToSet: { roles: "free_agent" },
                        }
                    );
                    await User.updateOne({ _id: userId }, { $pull: { roles: "viewer" } });
                } else {
                    // If already has a role, just add free_agent and set org
                    await User.updateOne(
                        { _id: userId },
                        {
                            $set: {
                                organization: organizationId,
                                [`roleOrganizations.free_agent`]: [organizationId],
                            },
                            $addToSet: { roles: "free_agent" },
                        }
                    );
                }
            } else {
                const salt = await bcrypt.genSalt(10);
                const hashedPassword = await bcrypt.hash(body.password, salt);

                const newUser = await User.create({
                    name: body.name.trim(),
                    email: body.email.toLowerCase().trim(),
                    phone: body.phone || "",
                    password: hashedPassword,
                    role: "free_agent",
                    roles: ["free_agent"],
                    organization: organizationId,
                    roleOrganizations: {
                        free_agent: [organizationId],
                    },
                });

                userId = newUser._id;
                playerName = newUser.name;
            }
        }

        await clearSoftDeletedPlayerDuplicate({ user: userId, organization: organizationId, name: playerName });
        const player = await Player.create({
            user: userId,
            name: playerName,
            email: body.email ? body.email.toLowerCase().trim() : "",
            phone: body.phone || "",
            organization: organizationId,
            status: "free_agent",
        });

        const populated = await Player.findById(player._id)
            .populate("user", "name email phone")
            .populate("organization", "name slug")
            .lean();

        return NextResponse.json({ success: true, data: populated }, { status: 201 });
    } catch (error) {
        if (error.status === 409) {
            return NextResponse.json({ success: false, error: error.message }, { status: 409 });
        }
        if (error.code === 11000) {
            return NextResponse.json(
                { success: false, error: "This user is already registered for this organization" },
                { status: 409 }
            );
        }
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}
