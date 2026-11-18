// Pure: builds the Mongo filter for the admin order list.
const { ORDER_STATUSES } = require("./orderStatus.js");

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * status "" -> everything except pending_payment, plus flagged pending_payment orders;
 * "needs_review" -> every flagged order; a known status -> that status; unknown -> null.
 * q matches the order number or the contact email exactly (case-insensitive).
 */
function buildOrderFilter({ status = "", q = "" } = {}) {
    const clauses = [];
    if (status === "needs_review") {
        clauses.push({ "needsReview.flag": true });
    } else if (status === "") {
        clauses.push({ $or: [{ status: { $ne: "pending_payment" } }, { "needsReview.flag": true }] });
    } else if (ORDER_STATUSES.includes(status)) {
        clauses.push({ status });
    } else {
        return null;
    }
    const term = String(q || "").trim();
    if (term) {
        const exact = new RegExp(`^${escapeRegex(term)}$`, "i");
        clauses.push({ $or: [{ number: exact }, { "contact.email": exact }] });
    }
    return clauses.length === 1 ? clauses[0] : { $and: clauses };
}

module.exports = { buildOrderFilter, escapeRegex };
