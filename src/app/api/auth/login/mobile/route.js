import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import dbConnect from "@/lib/dbConnect";
import User from "@/models/User";
import Role from "@/models/Role";
import "@/models/Organization"; // register schema for populate
import { signToken, MOBILE_COOKIE_NAME, mobileCookieOptions } from "@/lib/auth";
import { userRoles, canUseStatsApp, isStatsAppViewOnly } from "@/lib/statsAppAccess";

export async function POST(request) {
    try {
        await dbConnect();
        
        let body;
        try {
            body = await request.json();
        } catch (err) {
            return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
        }
        
        const { email, password, includeToken } = body;

        if (!email || !password) {
            return NextResponse.json(
                { success: false, error: "Email and password are required" },
                { status: 400 }
            );
        }

        const user = await User.findOne({ email }).populate("organization", "name slug logo");
        if (!user) {
            return NextResponse.json(
                { success: false, error: "Invalid email or password" },
                { status: 401 }
            );
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return NextResponse.json(
                { success: false, error: "Invalid email or password" },
                { status: 401 }
            );
        }

        // Statisticians record; Stats Viewers only watch (see statsAppAccess.js).
        const roles = userRoles(user);
        if (!canUseStatsApp(roles)) {
            return NextResponse.json(
                { success: false, error: "Only statisticians and stats viewers can access the app" },
                { status: 403 }
            );
        }
        const viewOnly = isStatsAppViewOnly(roles);

        const roleDocs = await Role.find({ slug: { $in: roles } }).lean();
        const perms = [...new Set(roleDocs.flatMap(r => r.permissions))];

        const token = await signToken({
            id: user._id.toString(),
            name: user.name,
            email: user.email,
            role: user.role,
            roles,
            permissions: perms,
            organization: user.organization
                ? {
                    id: user.organization._id.toString(),
                    name: user.organization.name,
                    slug: user.organization.slug,
                }
                : null,
        });

        const response = NextResponse.json(
            {
                success: true,
                data: {
                    id: user._id,
                    name: user.name,
                    email: user.email,
                    role: user.role,
                    roles,
                    permissions: perms,
                    viewOnly,
                    // Opt-in only: native apps that send it as a Bearer token
                    // need it in the body; the web stats app keeps the
                    // httpOnly cookie and never sees the token in JS.
                    ...(includeToken === true ? { token } : {}),
                    organization: user.organization
                        ? {
                            id: user.organization._id,
                            name: user.organization.name,
                            slug: user.organization.slug,
                            logo: user.organization.logo || "",
                        }
                        : null,
                },
            },
            { status: 200 }
        );
        // Same options the sliding renewal in lib/auth.js reissues it with.
        response.cookies.set(MOBILE_COOKIE_NAME, token, mobileCookieOptions());
        return response;
    } catch (error) {
        return NextResponse.json(
            { success: false, error: error.message },
            { status: 500 }
        );
    }
}
