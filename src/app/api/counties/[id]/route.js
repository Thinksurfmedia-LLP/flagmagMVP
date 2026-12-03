import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import County from "@/models/County";
import Location from "@/models/Location";
import { requireSiteAdmin } from "@/lib/apiAuth";

export async function GET(request, { params }) {
    try {
        await dbConnect();
        const { id } = await params;
        const counties = await County.find({ state: id }).sort({ name: 1 }).lean();
        return NextResponse.json({ success: true, data: counties });
    } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}

export async function PUT(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        await dbConnect();
        const { id } = await params;
        const body = await request.json();

        const county = await County.findByIdAndUpdate(id, body, { new: true, runValidators: true });
        if (!county) return NextResponse.json({ success: false, error: "County not found" }, { status: 404 });

        return NextResponse.json({ success: true, data: county });
    } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
}

export async function DELETE(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        await dbConnect();
        const { id } = await params;

        await Location.deleteMany({ county: id });
        await County.findByIdAndDelete(id);

        return NextResponse.json({ success: true, message: "County and its locations deleted" });
    } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}
