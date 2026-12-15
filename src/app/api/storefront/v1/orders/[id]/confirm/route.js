import { requireStorefront, sfOk, sfFail, sfFromError, readJsonBody } from "@/lib/storefront/auth";
import { confirmPayment } from "@/lib/storefront/orders";
import { HEX_ID_RE } from "@/lib/store/apiResponse";

export async function POST(request, { params }) {
    const auth = await requireStorefront(request, { allowInactive: true, limit: "none" });
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const { id } = await params;
        if (!HEX_ID_RE.test(id)) return sfFail("Order not found", 404, "not_found");
        const body = await readJsonBody(request);
        const result = await confirmPayment(sf, id, body);
        if (result.httpStatus === 200) {
            return sfOk({ order: result.order, alreadyConfirmed: result.alreadyConfirmed });
        }
        return sfFail(result.message, result.httpStatus, result.code, { order: result.order });
    } catch (err) {
        return sfFromError("orders/confirm", err);
    }
}
