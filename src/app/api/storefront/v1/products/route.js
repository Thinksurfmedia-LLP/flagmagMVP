import { after } from "next/server";
import { requireStorefront, sfOk, sfFromError } from "@/lib/storefront/auth";
import {
    PAGE_SIZE,
    getStorefrontProductsBySlugs,
    listStorefrontProducts,
} from "@/lib/storefront/catalog";
import { releaseExpiredReservations } from "@/lib/storefront/orders";

const MAX_SLUGS = 50;
const EXPIRY_SWEEP_LIMIT = 20;

const parseSlugs = (raw) => raw
    .split(",")
    .map((slug) => slug.trim())
    .filter(Boolean)
    .slice(0, MAX_SLUGS);

export async function GET(request) {
    const auth = await requireStorefront(request);
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const searchParams = new URL(request.url).searchParams;
        if (searchParams.has("slugs")) {
            const items = await getStorefrontProductsBySlugs(sf, parseSlugs(searchParams.get("slugs")));
            return sfOk(items);
        }
        after(() => releaseExpiredReservations({ limit: EXPIRY_SWEEP_LIMIT }).catch(() => {}));
        const result = await listStorefrontProducts(sf, searchParams);
        return sfOk(result.items, {
            meta: { total: result.total, page: result.page, pageCount: result.pageCount, pageSize: PAGE_SIZE },
        });
    } catch (err) {
        return sfFromError("products", err);
    }
}
