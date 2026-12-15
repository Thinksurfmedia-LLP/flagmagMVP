// Server-only: storefront API envelope helpers and API key authentication.
// Storefront routes never read cookies; they authenticate with x-storefront-key only.
import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import Storefront from "@/models/Storefront";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { createRateLimiter } from "@/lib/store/rateLimit";
import { parseApiKey, hashApiKey, keysMatch } from "@/lib/storefront/apiKey";
import { StorefrontError } from "@/lib/storefront/errors";

const NO_STORE = { "Cache-Control": "no-store" };
const WINDOW_MS = 60 * 1000;
const DEFAULT_READ_LIMIT = 6000;
const DEFAULT_WRITE_LIMIT = 600;
const BAD_KEY_WINDOW_MS = 10 * 60 * 1000;
const BAD_KEY_LIMIT = 30;

const badKeyLimiter = createRateLimiter({ limit: BAD_KEY_LIMIT, windowMs: BAD_KEY_WINDOW_MS });

export function sfOk(data, extra = {}, status = 200) {
    return NextResponse.json({ success: true, data, ...extra }, { status, headers: NO_STORE });
}

export function sfFail(error, status, code, extra = {}) {
    return NextResponse.json({ success: false, error, code, ...extra }, { status, headers: NO_STORE });
}

export function sfError(tag, err) {
    console.error(`[storefront/${tag}]`, err);
    return sfFail("Something went wrong", 500, "server_error");
}

export function sfFromError(tag, err) {
    if (err instanceof StorefrontError) {
        return sfFail(err.message, err.status, err.code, err.extra);
    }
    return sfError(tag, err);
}

/** Parsed JSON object body, or null for bad JSON and non-object bodies. */
export async function readJsonBody(request) {
    try {
        const body = await request.json();
        return body && typeof body === "object" && !Array.isArray(body) ? body : null;
    } catch {
        return null;
    }
}

function badKeyResponse(request) {
    if (!badKeyLimiter.hit(getClientIp(request))) {
        return sfFail("Too many requests", 429, "rate_limited");
    }
    return sfFail("Invalid storefront key", 401, "invalid_key");
}

function findStorefrontQuery(prefix, now) {
    return {
        $or: [
            { apiKeyPrefix: prefix },
            { previousApiKeyPrefix: prefix, previousKeyExpiresAt: { $gt: now } },
        ],
    };
}

/** Matches the presented key against the current or previous hash, depending on which prefix matched. */
function keyIsValid(doc, parsed) {
    const hash = hashApiKey(parsed.key);
    return doc.apiKeyPrefix === parsed.prefix
        ? keysMatch(hash, doc.apiKeyHash)
        : keysMatch(hash, doc.previousApiKeyHash);
}

function bucketLimit(doc, limit) {
    if (limit === "read") return { key: `sf:${doc._id}:r`, max: doc.readLimitPerMinute || DEFAULT_READ_LIMIT };
    return { key: `sf:${doc._id}:w`, max: doc.writeLimitPerMinute || DEFAULT_WRITE_LIMIT };
}

function checkStorefrontLimit(doc, limit) {
    if (limit === "none") return null;
    const { key, max } = bucketLimit(doc, limit);
    const { allowed, retryAfterSeconds } = checkRateLimit(key, { max, windowMs: WINDOW_MS });
    return allowed ? null : sfFail("Too many requests", 429, "rate_limited", { retryAfterSeconds });
}

/**
 * Authenticates a storefront server-to-server call.
 * @returns {Promise<{authorized: true, storefront: object} | {authorized: false, response: Response}>}
 */
export async function requireStorefront(request, { limit = "read", allowInactive = false } = {}) {
    const parsed = parseApiKey(request.headers.get("x-storefront-key"));
    if (!parsed) return { authorized: false, response: badKeyResponse(request) };

    let doc;
    try {
        await dbConnect();
        doc = await Storefront.findOne(findStorefrontQuery(parsed.prefix, new Date())).lean();
    } catch (err) {
        return { authorized: false, response: sfError("auth", err) };
    }
    if (!doc || !keyIsValid(doc, parsed)) return { authorized: false, response: badKeyResponse(request) };

    if (!doc.active && !allowInactive) {
        return { authorized: false, response: sfFail("This storefront is disabled", 403, "storefront_inactive") };
    }

    const limited = checkStorefrontLimit(doc, limit);
    if (limited) return { authorized: false, response: limited };

    return {
        authorized: true,
        storefront: { ...doc, apiKeyHash: undefined, previousApiKeyHash: undefined },
    };
}
