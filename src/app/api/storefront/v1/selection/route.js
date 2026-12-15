import { requireStorefront, sfOk, sfFail, sfFromError, readJsonBody } from "@/lib/storefront/auth";
import { getSelectionData, saveSelection } from "@/lib/storefront/catalog";
import { normalizeSelectionInput } from "@/lib/storefront/input";

export async function GET(request) {
    const auth = await requireStorefront(request, { allowInactive: true });
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        return sfOk(await getSelectionData(sf));
    } catch (err) {
        return sfFromError("selection", err);
    }
}

export async function PUT(request) {
    const auth = await requireStorefront(request, { allowInactive: true, limit: "write" });
    if (!auth.authorized) return auth.response;
    const sf = auth.storefront;
    try {
        const input = normalizeSelectionInput(await readJsonBody(request));
        if (!input.ok) return sfFail(input.error, 400, "invalid_input");
        return sfOk(await saveSelection(sf, input.value));
    } catch (err) {
        return sfFromError("selection", err);
    }
}
