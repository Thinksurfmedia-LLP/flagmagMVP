const test = require("node:test");
const assert = require("node:assert/strict");
const { storeGateDecision, isStoreGatedPath, previewRewriteTarget, ACCESS_COOKIE_VALUE } = require("../src/lib/storeAccess.js");

const closed = {};

test("gates store, wishlist, cart and checkout pages but not other pages", () => {
    for (const p of ["/store", "/store/order/1", "/wishlist", "/cart", "/checkout"]) assert.equal(isStoreGatedPath(p), true, p);
    for (const p of ["/", "/store-details", "/stats", "/store-preview"]) assert.equal(isStoreGatedPath(p), false, p);
});

test("maps the preview path onto the store path", () => {
    assert.equal(previewRewriteTarget("/store-preview"), "/store");
    assert.equal(previewRewriteTarget("/store-preview/"), "/store/");
    assert.equal(previewRewriteTarget("/store-preview/my-shirt"), "/store/my-shirt");
    assert.equal(previewRewriteTarget("/store-previews"), null);
    assert.equal(previewRewriteTarget("/store"), null);
});

test("public gets a 404 on gated pages without the cookie", () => {
    assert.equal(storeGateDecision({ pathname: "/store", cookie: undefined, env: closed }).action, "notFound");
    assert.equal(storeGateDecision({ pathname: "/cart", cookie: "nope", env: closed }).action, "notFound");
});

test("the preview path renders the store in place, no login or cookie needed", () => {
    const d = storeGateDecision({ pathname: "/store-preview", cookie: undefined, env: closed });
    assert.deepEqual(d, { action: "preview", rewriteTo: "/store" });
});

test("the cookie set by the preview path unlocks the store's own links", () => {
    for (const p of ["/store/my-shirt", "/cart", "/checkout", "/wishlist"]) {
        assert.equal(storeGateDecision({ pathname: p, cookie: ACCESS_COOKIE_VALUE, env: closed }).action, "next", p);
    }
});

test("opens everything when NEXT_PUBLIC_STORE_PUBLIC is true", () => {
    const env = { NEXT_PUBLIC_STORE_PUBLIC: "true" };
    assert.equal(storeGateDecision({ pathname: "/store", cookie: undefined, env }).action, "next");
});

test("non-store pages are untouched while closed", () => {
    assert.equal(storeGateDecision({ pathname: "/stats", cookie: undefined, env: closed }).action, "next");
});
