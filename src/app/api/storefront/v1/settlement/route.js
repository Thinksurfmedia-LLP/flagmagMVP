import { requireStorefront, sfOk, sfFromError } from "@/lib/storefront/auth";
import { getLedger } from "@/lib/storefront/ledgerStore";

const LEDGER_PAGE_SIZE = 50;

export async function GET(request) {
    const auth = await requireStorefront(request, { allowInactive: true });
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const searchParams = new URL(request.url).searchParams;
        const result = await getLedger(sf._id, {
            status: searchParams.get("status") ?? undefined,
            page: searchParams.get("page") ?? undefined,
        });
        return sfOk(result.rows, {
            meta: {
                total: result.total,
                page: result.page,
                pageCount: result.pageCount,
                pageSize: LEDGER_PAGE_SIZE,
            },
            totals: result.totals,
        });
    } catch (err) {
        return sfFromError("settlement", err);
    }
}
