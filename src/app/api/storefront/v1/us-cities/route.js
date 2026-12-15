import { requireStorefront, sfOk, sfFail, sfFromError } from "@/lib/storefront/auth";
import { isUsState, citiesForState } from "@/lib/store/usGeo";

export async function GET(request) {
    const auth = await requireStorefront(request);
    if (!auth.authorized) return auth.response;
    try {
        const raw = new URL(request.url).searchParams.get("state") || "";
        const state = raw.trim().toUpperCase();
        if (!isUsState(state)) return sfFail("Unknown state", 400, "invalid_input");
        return sfOk({ state, cities: citiesForState(state) });
    } catch (err) {
        return sfFromError("us-cities", err);
    }
}
