import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import Venue from "@/models/Location";
import League from "@/models/League";
import { requireAdmin } from "@/lib/apiAuth";
import { canManageCounty, orgForbidden } from "@/lib/orgAccess";
import { isValidPhoneNumber } from "@/lib/validators";

const VENUE_FORBIDDEN = "You can only manage venues in your organization's locations";

// Venues are shared by every organization operating in a county, so an
// organizer may only touch venues in a county their organization covers.
async function scopedVenue(authUser, id) {
    const venue = await Venue.findById(id).select("name county").lean();
    if (!venue) return { response: NextResponse.json({ success: false, error: "Venue not found" }, { status: 404 }) };
    if (!(await canManageCounty(authUser, { countyId: venue.county }))) return { response: orgForbidden(VENUE_FORBIDDEN) };
    return { venue };
}

export async function PUT(request, { params }) {
    try {
        const auth = await requireAdmin();
        if (!auth.authorized) return auth.response;

        await dbConnect();
        const { id } = await params;
        const body = await request.json();

        if (body.managerPhone !== undefined && !isValidPhoneNumber(body.managerPhone)) {
            return NextResponse.json({ success: false, error: "Enter a valid phone number (digits only, 7–15 digits)" }, { status: 400 });
        }

        const scoped = await scopedVenue(auth.user, id);
        if (scoped.response) return scoped.response;
        // Moving a venue to another county would sidestep the scope check.
        if (body.county !== undefined && String(body.county) !== String(scoped.venue.county)
            && !(await canManageCounty(auth.user, { countyId: body.county }))) {
            return orgForbidden(VENUE_FORBIDDEN);
        }

        const venue = await Venue.findByIdAndUpdate(id, body, { new: true, runValidators: true });
        if (!venue) return NextResponse.json({ success: false, error: "Venue not found" }, { status: 404 });

        return NextResponse.json({ success: true, data: venue });
    } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
}

export async function DELETE(request, { params }) {
    try {
        const auth = await requireAdmin();
        if (!auth.authorized) return auth.response;

        await dbConnect();
        const { id } = await params;

        const scoped = await scopedVenue(auth.user, id);
        if (scoped.response) return scoped.response;
        const { venue } = scoped;

        const referencingLeagues = await League.find({
            locations: venue.name,
        }).select("name").lean();

        if (referencingLeagues.length > 0) {
            const names = referencingLeagues.map((l) => l.name).join(", ");
            return NextResponse.json(
                {
                    success: false,
                    error: `Cannot delete this venue — it is used by ${referencingLeagues.length} league(s): ${names}. You can edit the venue instead.`,
                },
                { status: 400 }
            );
        }

        await Venue.findByIdAndDelete(id);

        return NextResponse.json({ success: true, message: "Venue deleted" });
    } catch (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}
