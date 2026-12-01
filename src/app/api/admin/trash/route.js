import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import { requireSiteAdmin } from "@/lib/apiAuth";
import { parseTrashQuery } from "@/lib/trashRules";
import { listTrash } from "@/lib/trashService";

export async function GET(request) {
    const auth = await requireSiteAdmin();
    if (!auth.authorized) return auth.response;

    const { searchParams } = new URL(request.url);
    const query = parseTrashQuery({
        type: searchParams.get("type") || undefined,
        page: searchParams.get("page") || undefined,
    });
    if (!query.ok) {
        return NextResponse.json({ success: false, error: query.error }, { status: 400 });
    }

    try {
        await dbConnect();
        const { items, pagination } = await listTrash(query);
        return NextResponse.json({ success: true, data: items, pagination });
    } catch (error) {
        console.error("Failed to list trash:", error);
        return NextResponse.json({ success: false, error: "Could not load the trash" }, { status: 500 });
    }
}
