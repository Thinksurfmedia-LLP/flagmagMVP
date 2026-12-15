import { requireStorefront, sfOk, sfFail, sfFromError } from "@/lib/storefront/auth";
import { getStorefrontProduct } from "@/lib/storefront/catalog";

export async function GET(request, { params }) {
    const auth = await requireStorefront(request);
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const { slug } = await params;
        const page = await getStorefrontProduct(sf, slug);
        if (!page) return sfFail("Product not found", 404, "not_found");
        return sfOk(page);
    } catch (err) {
        return sfFromError("products/[slug]", err);
    }
}
