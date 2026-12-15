// Server-only: settlement ledger reads and the manual settle action for one storefront.
import mongoose from "mongoose";
import dbConnect from "@/lib/dbConnect";
import Order from "@/models/Order";
import StorefrontSettlement from "@/models/StorefrontSettlement";
import { LEDGER_STATUSES, toLedgerRow, totalsFromGroups } from "@/lib/storefront/ledger";
import { StorefrontError } from "@/lib/storefront/errors";
import { toCents, fromCents } from "@/lib/store/money";

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const MAX_BATCHES = 100;
const REFUNDS_STATUS = "refunds";
const ALL_STATUS = "all";
const LEDGER_ROW_FIELDS = "number paidAt status totals.total settlement storefrontCustomer externalPayment.captureId updatedAt";

const toObjectId = (id) => new mongoose.Types.ObjectId(String(id));

function clampInt(value, fallback, min, max) {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

/** Cancelled storefront orders that still carry a recorded xFlag capture (money to return). */
export function refundsFilter(storefrontId) {
    return {
        storefront: storefrontId,
        source: "storefront",
        status: "cancelled",
        "externalPayment.captureId": { $nin: ["", null] },
    };
}

function ledgerFilter(storefrontId, status) {
    if (status === REFUNDS_STATUS) return refundsFilter(storefrontId);
    const statuses = status === ALL_STATUS ? LEDGER_STATUSES : [status];
    return { storefront: storefrontId, "settlement.status": { $in: statuses } };
}

function resolveStatus(status) {
    if (status === REFUNDS_STATUS || status === ALL_STATUS) return status;
    return LEDGER_STATUSES.includes(status) ? status : ALL_STATUS;
}

async function ledgerTotals(storefrontId) {
    const [groups, cancelledAfterSettlement, refunds] = await Promise.all([
        Order.aggregate([
            { $match: { storefront: storefrontId, "settlement.status": { $in: LEDGER_STATUSES } } },
            {
                $group: {
                    _id: "$settlement.status",
                    count: { $sum: 1 },
                    amount: { $sum: "$settlement.amountOwed" },
                },
            },
        ]),
        Order.countDocuments({ storefront: storefrontId, status: "cancelled", "settlement.status": "settled" }),
        Order.countDocuments(refundsFilter(storefrontId)),
    ]);
    return totalsFromGroups(groups, { cancelledAfterSettlement, refunds });
}

/**
 * One page of the ledger plus storefront-wide totals.
 * @returns {Promise<{rows: object[], total: number, page: number, pageCount: number, totals: object}>}
 */
export async function getLedger(storefrontId, { status = ALL_STATUS, page = 1, pageSize = DEFAULT_PAGE_SIZE } = {}) {
    await dbConnect();
    const storefrontOid = toObjectId(storefrontId);
    const resolved = resolveStatus(status);
    const safePage = clampInt(page, 1, 1, Number.MAX_SAFE_INTEGER);
    const safeSize = clampInt(pageSize, DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);
    const filter = ledgerFilter(storefrontOid, resolved);
    const sort = resolved === REFUNDS_STATUS ? { updatedAt: -1, _id: -1 } : { paidAt: -1, _id: -1 };

    const [total, orders, totals] = await Promise.all([
        Order.countDocuments(filter),
        Order.find(filter)
            .sort(sort)
            .skip((safePage - 1) * safeSize)
            .limit(safeSize)
            .select(LEDGER_ROW_FIELDS)
            .lean(),
        ledgerTotals(storefrontOid),
    ]);

    return {
        rows: orders.map(toLedgerRow),
        total,
        page: safePage,
        pageCount: Math.max(1, Math.ceil(total / safeSize)),
        totals,
    };
}

/** Most recent complete settlement batches, newest first. */
export async function listBatches(storefrontId, limit = 20) {
    await dbConnect();
    return StorefrontSettlement.find({ storefront: toObjectId(storefrontId), status: "complete" })
        .sort({ createdAt: -1, _id: -1 })
        .limit(clampInt(limit, 20, 1, MAX_BATCHES))
        .select("_id reference settledAt amount orderCount note createdAt")
        .lean();
}

function sumAmountOwedCents(orders) {
    return orders.reduce((sum, order) => sum + toCents(order.settlement?.amountOwed), 0);
}

/**
 * Marks unsettled orders as settled in one batch (PLAN §5). Steps run in order so a
 * crash leaves at most an incomplete "pending" batch, which listBatches never shows.
 * @returns {Promise<{batch: object, settledCount: number, skipped: string[]}>}
 */
export async function settleOrders(storefrontId, value, adminUserId) {
    await dbConnect();
    const storefrontOid = toObjectId(storefrontId);
    const batchId = new mongoose.Types.ObjectId();
    const settledAt = value.settledAt instanceof Date ? value.settledAt : new Date(value.settledAt);

    // 1. Create the pending batch first so every settled order can point at it.
    await StorefrontSettlement.create({
        _id: batchId,
        storefront: storefrontOid,
        status: "pending",
        reference: value.reference,
        settledAt,
        note: value.note || "",
        createdBy: adminUserId || null,
    });

    // 2. Settle only orders that are still unsettled and not pending or cancelled.
    const requestedIds = value.orderIds.map(toObjectId);
    await Order.updateMany(
        {
            _id: { $in: requestedIds },
            storefront: storefrontOid,
            "settlement.status": "unsettled",
            status: { $nin: ["pending_payment", "cancelled"] },
        },
        {
            $set: {
                "settlement.status": "settled",
                "settlement.batch": batchId,
                "settlement.reference": value.reference,
                "settlement.settledAt": settledAt,
            },
        }
    );

    // 3. Read back what actually got linked to this batch.
    const settled = await Order.find({ storefront: storefrontOid, "settlement.batch": batchId })
        .select("_id settlement.amountOwed")
        .lean();

    // 4. Nothing settled: remove the pending batch and report the failure.
    if (settled.length === 0) {
        await StorefrontSettlement.deleteOne({ _id: batchId });
        throw new StorefrontError("nothing_settled", 400, "None of the selected orders could be settled");
    }

    // 5. Complete the batch with its totals.
    const settledIds = new Set(settled.map((order) => String(order._id)));
    const batch = await StorefrontSettlement.findByIdAndUpdate(
        batchId,
        {
            $set: {
                orders: settled.map((order) => order._id),
                orderCount: settled.length,
                amount: fromCents(sumAmountOwedCents(settled)),
                status: "complete",
            },
        },
        { returnDocument: "after" }
    ).lean();

    return {
        batch,
        settledCount: settled.length,
        skipped: value.orderIds.map(String).filter((id) => !settledIds.has(id)),
    };
}
