import { requireStorefront, sfOk, sfFail, sfFromError } from "@/lib/storefront/auth";
import { listCustomerOrders } from "@/lib/storefront/orders";
import { HEX_ID_RE } from "@/lib/store/apiResponse";

export async function GET(request, { params }) {
    const auth = await requireStorefront(request, { allowInactive: true });
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const { customerId } = await params;
        if (!HEX_ID_RE.test(customerId)) return sfFail("Invalid customer id", 400, "invalid_input");
        return sfOk(await listCustomerOrders(sf, customerId.toLowerCase()));
    } catch (err) {
        return sfFromError("customers/orders", err);
    }
}
