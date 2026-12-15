import dbConnect from "@/lib/dbConnect";
import Storefront from "@/models/Storefront";
import Order from "@/models/Order";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { generateApiKey } from "@/lib/storefront/apiKey";
import { normalizeStorefrontInput } from "@/lib/storefront/input";
import { ok, created, fail, readJson, handleError } from "@/lib/store/apiResponse";

const DUPLICATE = "Slug or order prefix already in use";
const KEY_ATTEMPTS = 5;
const HIDDEN_FIELDS = ["apiKeyHash", "previousApiKeyHash", "previousApiKeyPrefix"];
const LIST_FIELDS = [
    "name", "slug", "active", "apiKeyPrefix", "keyRotatedAt", "previousKeyExpiresAt",
    "orderNumberPrefix", "commissionPercent", "reservationMinutes", "maxUnsettledAmount", "products",
].join(" ");

/** Storefront as returned to the admin UI: never includes key hashes or previous prefix. */
function publicView(doc) {
    const plain = typeof doc.toObject === "function" ? doc.toObject() : doc;
    const visible = Object.fromEntries(Object.entries(plain).filter(([key]) => !HIDDEN_FIELDS.includes(key)));
    return JSON.parse(JSON.stringify(visible));
}

/** A key prefix not used by any storefront's current or previous key. */
async function freshKey() {
    for (let attempt = 0; attempt < KEY_ATTEMPTS; attempt++) {
        const key = generateApiKey();
        const taken = await Storefront.exists({
            $or: [{ apiKeyPrefix: key.prefix }, { previousApiKeyPrefix: key.prefix }],
        });
        if (!taken) return key;
    }
    throw new Error("Could not find a free storefront key prefix");
}

function isKeyPrefixCollision(err) {
    return err?.code === 11000 && Boolean(err.keyPattern?.apiKeyPrefix || /apiKeyPrefix/.test(err.message || ""));
}

/** Creates the storefront; a key prefix that loses a race is regenerated once. */
async function createWithKey(value, adminId, canRetry = true) {
    const key = await freshKey();
    try {
        const doc = await Storefront.create({
            ...value,
            apiKeyPrefix: key.prefix,
            apiKeyHash: key.hash,
            keyRotatedAt: new Date(),
            createdBy: adminId,
        });
        return { doc, apiKey: key.key };
    } catch (err) {
        if (canRetry && isKeyPrefixCollision(err)) return createWithKey(value, adminId, false);
        throw err;
    }
}

function listView(sf, unsettledByStorefront) {
    return {
        _id: String(sf._id),
        name: sf.name,
        slug: sf.slug,
        active: sf.active,
        apiKeyPrefix: sf.apiKeyPrefix,
        keyRotatedAt: sf.keyRotatedAt,
        previousKeyExpiresAt: sf.previousKeyExpiresAt,
        orderNumberPrefix: sf.orderNumberPrefix,
        commissionPercent: sf.commissionPercent,
        reservationMinutes: sf.reservationMinutes,
        maxUnsettledAmount: sf.maxUnsettledAmount,
        selectedCount: (sf.products || []).length,
        unsettled: unsettledByStorefront.get(String(sf._id)) ?? { count: 0, amount: 0 },
    };
}

async function unsettledTotals() {
    const groups = await Order.aggregate([
        { $match: { source: "storefront", "settlement.status": "unsettled" } },
        {
            $group: {
                _id: "$storefront",
                count: { $sum: 1 },
                amount: { $sum: "$settlement.amountOwed" },
            },
        },
    ]);
    return new Map(groups.map((group) => [String(group._id), { count: group.count, amount: group.amount }]));
}

// GET all storefronts, by name (site admin)
export async function GET() {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        await dbConnect();
        const [storefronts, unsettledByStorefront] = await Promise.all([
            Storefront.find().sort({ name: 1 }).select(LIST_FIELDS).lean(),
            unsettledTotals(),
        ]);
        return ok(storefronts.map((sf) => listView(sf, unsettledByStorefront)));
    } catch (err) {
        return handleError("storefronts", err, DUPLICATE);
    }
}

// POST create storefront (site admin); the plaintext apiKey is returned once
export async function POST(request) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const body = await readJson(request);
        if (body === null) return fail("Invalid request body", 400);
        const input = normalizeStorefrontInput(body, { partial: false });
        if (!input.ok) return fail(input.error, 400);

        await dbConnect();
        const { doc, apiKey } = await createWithKey(input.value, auth.user.id);
        return created({ storefront: publicView(doc), apiKey });
    } catch (err) {
        return handleError("storefronts", err, DUPLICATE);
    }
}
