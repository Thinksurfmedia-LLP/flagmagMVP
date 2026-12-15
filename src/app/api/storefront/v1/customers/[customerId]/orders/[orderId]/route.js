import { requireStorefront, sfOk, sfFail, sfFromError } from "@/lib/storefront/auth";
import { getCustomerOrder } from "@/lib/storefront/orders";
import { HEX_ID_RE } from "@/lib/store/apiResponse";

export async function GET(request, { params }) {
    const auth = await requireStorefront(request, { allowInactive: true });
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const { customerId, orderId } = await params;
        if (!HEX_ID_RE.test(customerId) || !HEX_ID_RE.test(orderId)) {
            return sfFail("Order not found", 404, "not_found");
        }
        const order = await getCustomerOrder(sf, customerId.toLowerCase(), orderId.toLowerCase());
        if (!order) return sfFail("Order not found", 404, "not_found");
        return sfOk(order);
    } catch (err) {
        return sfFromError("customers/order", err);
    }
}
