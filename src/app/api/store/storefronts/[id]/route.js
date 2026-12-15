import dbConnect from "@/lib/dbConnect";
import Storefront from "@/models/Storefront";
import "@/models/Organization";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { generateApiKey, PREVIOUS_KEY_GRACE_MS } from "@/lib/storefront/apiKey";
import { normalizeStorefrontInput } from "@/lib/storefront/input";
import { getSelectionData } from "@/lib/storefront/catalog";
import { getLedger } from "@/lib/storefront/ledgerStore";
import { ok, fail, readJson, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";

const NOT_FOUND = "Storefront not found";
const DUPLICATE = "Slug or order prefix already in use";
const KEY_ATTEMPTS = 5;
const HIDDEN_FIELDS = ["apiKeyHash", "previousApiKeyHash", "previousApiKeyPrefix"];
const ORG_POPULATE = { path: "allowedOrganizations", select: "name slug" };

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

/**
 * Moves the current key to previous (valid for PREVIOUS_KEY_GRACE_MS) and installs a new one.
 * Compare-and-swap on the current prefix; resolves null when the key changed underneath us.
 */
async function rotateWithKey(id, current, canRetry = true) {
    const now = new Date();
    const key = await freshKey();
    try {
        const doc = await Storefront.findOneAndUpdate(
            { _id: id, apiKeyPrefix: current.apiKeyPrefix },
            {
                $set: {
                    previousApiKeyPrefix: current.apiKeyPrefix,
                    previousApiKeyHash: current.apiKeyHash,
                    previousKeyExpiresAt: new Date(now.getTime() + PREVIOUS_KEY_GRACE_MS),
                    apiKeyPrefix: key.prefix,
                    apiKeyHash: key.hash,
                    keyRotatedAt: now,
                },
            },
            { returnDocument: "after" }
        ).lean();
        return doc ? { doc, apiKey: key.key } : null;
    } catch (err) {
        if (canRetry && isKeyPrefixCollision(err)) return rotateWithKey(id, current, false);
        throw err;
    }
}

async function viewOf(id) {
    const sf = await Storefront.findById(id).lean();
    if (!sf) return null;
    return publicView(await Storefront.populate(sf, ORG_POPULATE));
}

// GET one storefront with its selection and ledger totals (site admin)
export async function GET(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);

        await dbConnect();
        // Raw (unpopulated) document: scope helpers cast allowedOrganizations to ObjectIds.
        const raw = await Storefront.findById(id).lean();
        if (!raw) return fail(NOT_FOUND, 404);

        const [storefront, selection, ledger] = await Promise.all([
            viewOf(id),
            getSelectionData(raw),
            getLedger(id, { page: 1, pageSize: 1 }),
        ]);
        return ok({ storefront, selection, ledgerTotals: ledger.totals });
    } catch (err) {
        return handleError("storefronts/[id]", err, DUPLICATE);
    }
}

// PATCH settings, rotate_key or revoke_previous_key (site admin)
export async function PATCH(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return fail(NOT_FOUND, 404);

        const body = await readJson(request);
        if (body === null || typeof body !== "object" || Array.isArray(body)) {
            return fail("Invalid request body", 400);
        }

        await dbConnect();
        if (!("action" in body)) return updateSettings(id, body);
        if (body.action === "rotate_key") return rotateKey(id);
        if (body.action === "revoke_previous_key") return revokePrevious(id);
        return fail("Unknown action", 400);
    } catch (err) {
        return handleError("storefronts/[id]", err, DUPLICATE);
    }
}

async function updateSettings(id, body) {
    const input = normalizeStorefrontInput(body, { partial: true });
    if (!input.ok) return fail(input.error, 400);

    const updated = await Storefront.findByIdAndUpdate(
        id,
        { $set: input.value },
        { returnDocument: "after", runValidators: true }
    ).lean();
    if (!updated) return fail(NOT_FOUND, 404);
    return ok({ storefront: publicView(await Storefront.populate(updated, ORG_POPULATE)) });
}

async function rotateKey(id) {
    const current = await Storefront.findById(id).select("apiKeyPrefix apiKeyHash").lean();
    if (!current) return fail(NOT_FOUND, 404);

    const rotated = await rotateWithKey(id, current);
    if (!rotated) return fail("The key changed while rotating. Reload and try again.", 409);
    return ok({ storefront: publicView(await Storefront.populate(rotated.doc, ORG_POPULATE)), apiKey: rotated.apiKey });
}

async function revokePrevious(id) {
    const updated = await Storefront.findByIdAndUpdate(
        id,
        { $set: { previousApiKeyPrefix: "", previousApiKeyHash: "", previousKeyExpiresAt: null } },
        { returnDocument: "after" }
    ).lean();
    if (!updated) return fail(NOT_FOUND, 404);
    return ok({ storefront: publicView(await Storefront.populate(updated, ORG_POPULATE)) });
}
