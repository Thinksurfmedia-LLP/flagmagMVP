import { requireStorefront, sfOk, sfFromError } from "@/lib/storefront/auth";
import { CURATION_PAGE_SIZE, getCurationCatalog } from "@/lib/storefront/catalog";

export async function GET(request) {
    const auth = await requireStorefront(request, { allowInactive: true });
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const searchParams = new URL(request.url).searchParams;
        const result = await getCurationCatalog(sf, searchParams);
        return sfOk(result.items, {
            meta: {
                total: result.total,
                page: result.page,
                pageCount: result.pageCount,
                pageSize: CURATION_PAGE_SIZE,
            },
            filters: result.filters,
        });
    } catch (err) {
        return sfFromError("catalog", err);
    }
}
