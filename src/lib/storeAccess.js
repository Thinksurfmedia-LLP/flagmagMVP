// Pre-launch gate for the public store pages. Until NEXT_PUBLIC_STORE_PUBLIC
// is "true", /store and friends answer 404 for the public. The client opens
// the store at PREVIEW_PATH instead: it renders the store right there (no
// redirect) and sets a cookie so the store's own links (/store/<slug>, cart,
// checkout) keep working for that browser.

const GATED_PREFIXES = ["/store", "/wishlist", "/cart", "/checkout"];
const PREVIEW_PATH = "/store-preview";
const ACCESS_COOKIE = "store_preview";
const ACCESS_COOKIE_VALUE = "granted";
const ACCESS_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

function isStorePublic(env) {
    return env.NEXT_PUBLIC_STORE_PUBLIC === "true";
}

function isUnder(pathname, prefix) {
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isStoreGatedPath(pathname) {
    return GATED_PREFIXES.some((p) => isUnder(pathname, p));
}

// "/store-preview" -> "/store", "/store-preview/x" -> "/store/x", else null.
function previewRewriteTarget(pathname) {
    if (!isUnder(pathname, PREVIEW_PATH)) return null;
    return `/store${pathname.slice(PREVIEW_PATH.length)}`;
}

// Returns { action: "next" | "notFound" | "preview", rewriteTo? }.
function storeGateDecision({ pathname, cookie, env }) {
    if (isStorePublic(env)) return { action: "next" };

    const target = previewRewriteTarget(pathname);
    if (target !== null) return { action: "preview", rewriteTo: target };

    if (!isStoreGatedPath(pathname)) return { action: "next" };
    return cookie === ACCESS_COOKIE_VALUE ? { action: "next" } : { action: "notFound" };
}

module.exports = {
    PREVIEW_PATH,
    ACCESS_COOKIE,
    ACCESS_COOKIE_VALUE,
    ACCESS_COOKIE_MAX_AGE,
    isStorePublic,
    isStoreGatedPath,
    previewRewriteTarget,
    storeGateDecision,
};
