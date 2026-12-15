import { requireStorefront, sfOk, sfFail, sfFromError } from "@/lib/storefront/auth";
import { prepareCapture } from "@/lib/storefront/orders";
import { HEX_ID_RE } from "@/lib/store/apiResponse";

export async function POST(request, { params }) {
    const auth = await requireStorefront(request, { limit: "write" });
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return sfFail("Order not found", 404, "not_found");
        return sfOk(await prepareCapture(sf, id));
    } catch (err) {
        return sfFromError("orders/prepare-capture", err);
    }
}
