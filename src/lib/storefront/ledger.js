// Settlement ledger helpers: what FlagMag owes a storefront per paid order.

const { toCents, fromCents } = require("../store/money.js");

const LEDGER_STATUSES = ["unsettled", "settled", "void"];

/** ISO string for a date-like value, or null when missing or invalid. */
function toIso(value) {
    if (!value) {
        return null;
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Amount owed to the storefront after commission, in dollars rounded to cents. */
function amountOwed(total, commissionPercent) {
    const cents = toCents(total);
    const percent = Number(commissionPercent) || 0;
    return fromCents(cents - Math.round((cents * percent) / 100));
}

function isCancelledAfterSettlement(order) {
    return order.status === "cancelled" && order.settlement?.status === "settled";
}

/** One row of the settlement ledger (LedgerRow in PLAN §3.1). */
function toLedgerRow(order) {
    return {
        orderId: String(order._id),
        number: order.number || "",
        paidAt: toIso(order.paidAt),
        orderStatus: order.status || "",
        total: Number(order.totals?.total) || 0,
        amountOwed: Number(order.settlement?.amountOwed) || 0,
        commissionPercent: Number(order.settlement?.commissionPercent) || 0,
        settlementStatus: order.settlement?.status || "none",
        settledAt: toIso(order.settlement?.settledAt),
        reference: order.settlement?.reference || "",
        batchId: order.settlement?.batch ? String(order.settlement.batch) : null,
        customerEmail: order.storefrontCustomer?.email || "",
        customerName: order.storefrontCustomer?.name || "",
        captureId: order.externalPayment?.captureId || "",
        cancelledAfterSettlement: isCancelledAfterSettlement(order),
    };
}

/**
 * Builds LedgerTotals from aggregation groups ([{ _id: status, count, amount }]).
 * Every status is present, with zeros when a group is missing.
 */
function totalsFromGroups(groups, { cancelledAfterSettlement = 0, refunds = 0 } = {}) {
    const totals = {};
    for (const status of LEDGER_STATUSES) {
        totals[status] = { count: 0, amount: 0 };
    }
    for (const group of groups || []) {
        if (LEDGER_STATUSES.includes(group._id)) {
            totals[group._id] = {
                count: Number(group.count) || 0,
                amount: fromCents(toCents(group.amount)),
            };
        }
    }
    return {
        unsettled: totals.unsettled,
        settled: totals.settled,
        void: totals.void,
        cancelledAfterSettlement: Number(cancelledAfterSettlement) || 0,
        refunds: Number(refunds) || 0,
    };
}

module.exports = {
    LEDGER_STATUSES,
    toIso,
    amountOwed,
    isCancelledAfterSettlement,
    toLedgerRow,
    totalsFromGroups,
};
