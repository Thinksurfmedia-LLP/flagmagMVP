import dbConnect from "@/lib/dbConnect";
import Storefront from "@/models/Storefront";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { normalizeSettleInput } from "@/lib/storefront/input";
import { StorefrontError } from "@/lib/storefront/errors";
import { getLedger, listBatches, settleOrders } from "@/lib/storefront/ledgerStore";
import { ok, fail, readJson, handleError, HEX_ID_RE } from "@/lib/store/apiResponse";

const NOT_FOUND = "Storefront not found";
const CONFLICT = "Settlement conflict, please try again";

function batchView(batch) {
    return {
        _id: String(batch._id),
        reference: batch.reference,
        settledAt: batch.settledAt,
        amount: batch.amount,
        orderCount: batch.orderCount,
        note: batch.note,
        createdAt: batch.createdAt,
    };
}

/** Resolves to a 404 response when the id is malformed or no storefront has it. */
async function missingStorefront(id) {
    if (!HEX_ID_RE.test(id)) return true;
    await dbConnect();
    return !(await Storefront.exists({ _id: id }));
}

// GET ledger rows, totals and recent batches for one storefront (site admin)
export async function GET(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        if (await missingStorefront(id)) return fail(NOT_FOUND, 404);

        const search = new URL(request.url).searchParams;
        const [ledger, batches] = await Promise.all([
            getLedger(id, { status: search.get("status") || "all", page: search.get("page") || 1 }),
            listBatches(id),
        ]);
        return ok(ledger.rows, undefined, {
            meta: { total: ledger.total, page: ledger.page, pageCount: ledger.pageCount },
            totals: ledger.totals,
            batches: batches.map(batchView),
        });
    } catch (err) {
        return handleError("storefronts/settlement", err, CONFLICT);
    }
}

// POST mark selected unsettled orders as settled in one batch (site admin)
export async function POST(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        const { id } = await params;
        if (await missingStorefront(id)) return fail(NOT_FOUND, 404);

        const body = await readJson(request);
        if (body === null) return fail("Invalid request body", 400);
        const input = normalizeSettleInput(body);
        if (!input.ok) return fail(input.error, 400);

        const result = await settleOrders(id, input.value, auth.user.id);
        return ok({
            batch: batchView(result.batch),
            settledCount: result.settledCount,
            skipped: result.skipped,
        });
    } catch (err) {
        if (err instanceof StorefrontError) return fail(err.message, err.status);
        return handleError("storefronts/settlement", err, CONFLICT);
    }
}
