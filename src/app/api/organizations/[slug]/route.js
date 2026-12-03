import { NextResponse } from "next/server";
import dbConnect from "@/lib/dbConnect";
import Organization from "@/models/Organization";
import { requireAdmin, requireSiteAdmin, hasRole } from "@/lib/apiAuth";
import { canManageOrganization, orgForbidden } from "@/lib/orgAccess";

const ORGANIZER_PROTECTED_FIELDS = [
    "_id", "slug", "locations", "rating", "memberCount", "sessionsInvalidatedAt", "createdAt", "updatedAt",
];

// GET single organization
export async function GET(request, { params }) {
    try {
        await dbConnect();
        const { slug } = await params;
        const organization = await Organization.findOne({ slug }).lean();

        if (!organization) {
            return NextResponse.json(
                { success: false, error: "Organization not found" },
                { status: 404 }
            );
        }

        return NextResponse.json(
            { success: true, data: organization },
            { status: 200 }
        );
    } catch (error) {
        return NextResponse.json(
            { success: false, error: error.message },
            { status: 500 }
        );
    }
}

// UPDATE organization (admin/organizer only)
export async function PUT(request, { params }) {
    try {
        const auth = await requireAdmin();
        if (!auth.authorized) return auth.response;

        await dbConnect();
        const { slug } = await params;
        const body = await request.json();

        const existing = await Organization.findOne({ slug }).select("_id").lean();
        if (!existing) {
            return NextResponse.json(
                { success: false, error: "Organization not found" },
                { status: 404 }
            );
        }
        if (!(await canManageOrganization(auth.user, existing._id))) return orgForbidden();

        // Organizers edit their org's profile, not the fields that define its
        // identity or scope: `locations` decides which counties' venues they
        // may manage, and `slug` is the org's address everywhere.
        if (!hasRole(auth.user, "admin")) {
            for (const field of ORGANIZER_PROTECTED_FIELDS) delete body[field];
        }

        const organization = await Organization.findOneAndUpdate(
            { slug },
            body,
            { new: true, runValidators: true }
        );

        if (!organization) {
            return NextResponse.json(
                { success: false, error: "Organization not found" },
                { status: 404 }
            );
        }

        return NextResponse.json(
            { success: true, data: organization },
            { status: 200 }
        );
    } catch (error) {
        return NextResponse.json(
            { success: false, error: error.message },
            { status: 500 }
        );
    }
}

// DELETE organization (site admin only)
export async function DELETE(request, { params }) {
    try {
        const auth = await requireSiteAdmin();
        if (!auth.authorized) return auth.response;

        await dbConnect();
        const { slug } = await params;
        const organization = await Organization.findOneAndDelete({ slug });

        if (!organization) {
            return NextResponse.json(
                { success: false, error: "Organization not found" },
                { status: 404 }
            );
        }

        return NextResponse.json(
            { success: true, message: "Organization deleted" },
            { status: 200 }
        );
    } catch (error) {
        return NextResponse.json(
            { success: false, error: error.message },
            { status: 500 }
        );
    }
}
