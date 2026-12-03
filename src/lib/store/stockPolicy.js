const { LOW_STOCK_THRESHOLD } = require("./pricing.js");
const { MAX_QTY } = require("./cart.js");

const isBackorder = (policy) => policy === "backorder";
const onHand = (stock) => Math.max(Number(stock) || 0, 0);

function lineAvailability({ stock, policy, qty }) {
    const available = onHand(stock);
    if (isBackorder(policy)) {
        return { ok: true, backorderQty: Math.max(0, qty - available) };
    }
    if (available === 0) return { ok: false, error: "Sold out" };
    if (qty > available) return { ok: false, error: `Only ${available} left` };
    return { ok: true, backorderQty: 0 };
}

function variantStockLine({ stock, policy }) {
    const available = onHand(stock);
    if (available > LOW_STOCK_THRESHOLD) return "In stock";
    if (available > 0) return `Only ${available} left`;
    return isBackorder(policy) ? "Back-order — ships when restocked" : "Sold out";
}

function isSelectable({ stock, policy }) {
    return isBackorder(policy) || onHand(stock) > 0;
}

/** How many of `requested` may be added given what the cart already holds (stop: stock cap; always: line cap). */
function addableQty({ stock, policy, inCart, requested }) {
    const held = Math.max(Number(inCart) || 0, 0);
    const lineRoom = Math.max(MAX_QTY - held, 0);
    const room = isBackorder(policy) ? lineRoom : Math.min(lineRoom, Math.max(onHand(stock) - held, 0));
    return Math.max(Math.min(Math.floor(Number(requested) || 0), room), 0);
}

module.exports = { lineAvailability, variantStockLine, isSelectable, addableQty };
