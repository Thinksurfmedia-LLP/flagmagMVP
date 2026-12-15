import { requireStorefront, sfOk, sfFromError } from "@/lib/storefront/auth";
import { getStorefrontMeta } from "@/lib/storefront/catalog";

export async function GET(request) {
    const auth = await requireStorefront(request);
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        return sfOk(await getStorefrontMeta(sf));
    } catch (err) {
        return sfFromError("meta", err);
    }
}
