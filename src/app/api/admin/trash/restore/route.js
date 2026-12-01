import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { parseRestoreRequest } from "@/lib/trashRules";
import { restoreTrashedDoc } from "@/lib/trashService";

export async function POST(request) {
    const auth = await requireSiteAdmin();
    if (!auth.authorized) return auth.response;

    let body;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = parseRestoreRequest(body);
    if (!parsed.ok) {
        return NextResponse.json({ success: false, error: parsed.error }, { status: 400 });
    }

    try {
        await dbConnect();
        const result = await restoreTrashedDoc(parsed);
        if (!result.ok) {
            return NextResponse.json({ success: false, error: result.error }, { status: result.status });
        }
        return NextResponse.json({ success: true, restored: result.restored });
    } catch (error) {
        console.error("Failed to restore from trash:", error);
        return NextResponse.json({ success: false, error: "Could not restore this item" }, { status: 500 });
    }
}
