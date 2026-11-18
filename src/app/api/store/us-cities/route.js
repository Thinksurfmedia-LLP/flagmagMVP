import { citiesForState, isUsState } from "@/lib/store/usGeo";
import { ok, fail, handleError } from "@/lib/store/apiResponse";

// GET cities for a US state (public)
export async function GET(request) {
    try {
        const state = String(new URL(request.url).searchParams.get("state") || "").trim().toUpperCase();
        if (!isUsState(state)) return fail("Unknown state", 400);
        return ok({ state, cities: citiesForState(state) }, { headers: { "Cache-Control": "public, max-age=86400" } });
    } catch (err) {
        return handleError("us-cities", err);
    }
}
