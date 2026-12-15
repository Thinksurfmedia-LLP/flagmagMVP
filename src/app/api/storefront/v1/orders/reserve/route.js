import { requireStorefront, sfOk, sfFail, sfFromError, readJsonBody } from "@/lib/storefront/auth";
import { reserveOrder } from "@/lib/storefront/orders";

export async function POST(request) {
    const auth = await requireStorefront(request, { limit: "write" });
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const body = await readJsonBody(request);
        if (!body) return sfFail("Invalid request body", 400, "invalid_input");
        const result = await reserveOrder(sf, body);
        return sfOk(result, {}, result.reused ? 200 : 201);
    } catch (err) {
        return sfFromError("orders/reserve", err);
    }
}
