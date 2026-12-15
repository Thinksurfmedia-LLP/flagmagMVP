import { requireStorefront, sfOk, sfFail, sfFromError, readJsonBody } from "@/lib/storefront/auth";
import { normalizeReleaseInput } from "@/lib/storefront/input";
import { releaseForStorefront } from "@/lib/storefront/orders";
import { HEX_ID_RE } from "@/lib/store/apiResponse";

export async function POST(request, { params }) {
    const auth = await requireStorefront(request, { allowInactive: true, limit: "write" });
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return sfFail("Order not found", 404, "not_found");
        const input = normalizeReleaseInput(await readJsonBody(request));
        if (!input.ok) return sfFail(input.error, 400, "invalid_input");
        return sfOk(await releaseForStorefront(sf, id, input.value.reason));
    } catch (err) {
        return sfFromError("orders/release", err);
    }
}
