// Cart core (pure, CommonJS for `node --test`) plus a guarded localStorage adapter.
// The cart only stores ids and quantities; prices always come from the server quote.

const STORAGE_KEY = "flagmag.cart.v1";
const CHANGE_EVENT = "cart:change";
const MAX_LINES = 50;
const MAX_QTY = 99;
const HEX_ID_RE = /^[a-f0-9]{24}$/i;

const FULFILMENTS = ["ship", "pickup"];

const emptyCart = () => ({ items: [], couponCode: "", preferredFulfilment: "" });
const clampQty = (qty) => Math.min(Math.max(Math.floor(Number(qty) || 0), 0), MAX_QTY);
const itemsOf = (cart) => (cart && Array.isArray(cart.items) ? cart.items : []);
const couponOf = (cart) => (cart && typeof cart.couponCode === "string" ? cart.couponCode : "");
const fulfilmentOf = (cart) => (cart && FULFILMENTS.includes(cart.preferredFulfilment) ? cart.preferredFulfilment : "");

function addLine(cart, { productId, variantId, qty } = {}) {
    const items = itemsOf(cart);
    const couponCode = couponOf(cart);
    const preferredFulfilment = fulfilmentOf(cart);
    const amount = clampQty(qty);
    if (!HEX_ID_RE.test(productId) || !HEX_ID_RE.test(variantId) || amount < 1) return { items: [...items], couponCode, preferredFulfilment };
    const existing = items.find((l) => l.variantId === variantId);
    if (existing) {
        return {
            items: items.map((l) => (l === existing ? { ...l, qty: clampQty(l.qty + amount) } : l)),
            couponCode,
            preferredFulfilment,
        };
    }
    if (items.length >= MAX_LINES) return { items: [...items], couponCode, preferredFulfilment };
    return { items: [...items, { productId, variantId, qty: amount }], couponCode, preferredFulfilment };
}

function setQty(cart, variantId, qty) {
    const amount = clampQty(qty);
    const items = itemsOf(cart);
    return {
        items: amount < 1
            ? items.filter((l) => l.variantId !== variantId)
            : items.map((l) => (l.variantId === variantId ? { ...l, qty: amount } : l)),
        couponCode: couponOf(cart),
        preferredFulfilment: fulfilmentOf(cart),
    };
}

function removeLine(cart, variantId) {
    return { items: itemsOf(cart).filter((l) => l.variantId !== variantId), couponCode: couponOf(cart), preferredFulfilment: fulfilmentOf(cart) };
}

function setCoupon(cart, code) {
    return {
        items: [...itemsOf(cart)],
        couponCode: typeof code === "string" ? code.trim().toUpperCase() : "",
        preferredFulfilment: fulfilmentOf(cart),
    };
}

/** Accepts only "ship", "pickup" or ""; anything else leaves the cart unchanged. */
function setPreferredFulfilment(cart, value) {
    const next = value === "" || FULFILMENTS.includes(value) ? value : fulfilmentOf(cart);
    return { items: [...itemsOf(cart)], couponCode: couponOf(cart), preferredFulfilment: next };
}

function lineCount(cart) {
    return itemsOf(cart).reduce((sum, l) => sum + (Number(l.qty) || 0), 0);
}

/** Corrupt, wrong-shape or invalid input yields an empty cart; bad lines are dropped. */
function parseStored(raw) {
    let data;
    try {
        data = JSON.parse(raw);
    } catch {
        return emptyCart();
    }
    if (!data || typeof data !== "object" || !Array.isArray(data.items)) return emptyCart();
    let cart = emptyCart();
    for (const entry of data.items) {
        if (entry && typeof entry === "object") cart = addLine(cart, entry);
    }
    return setPreferredFulfilment(setCoupon(cart, data.couponCode), data.preferredFulfilment);
}

function readCart() {
    if (typeof window === "undefined") return emptyCart();
    try {
        return parseStored(window.localStorage.getItem(STORAGE_KEY));
    } catch {
        return emptyCart();
    }
}

function writeCart(cart) {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
    } catch {
        // Storage unavailable (private mode / quota): the in-memory UI still updates below.
    }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: cart }));
}

module.exports = {
    addLine, setQty, removeLine, setCoupon, setPreferredFulfilment, parseStored, lineCount, readCart, writeCart,
    STORAGE_KEY, CHANGE_EVENT, MAX_LINES, MAX_QTY,
};
