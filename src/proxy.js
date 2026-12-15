import { NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { readPolicy as readSessionPolicy, lastScheduledLogout } from "@/lib/sessionPolicy";
import { storeGateDecision, ACCESS_COOKIE, ACCESS_COOKIE_VALUE, ACCESS_COOKIE_MAX_AGE } from "@/lib/storeAccess";

const JWT_SECRET = new TextEncoder().encode(
    process.env.JWT_SECRET || "fallback-secret-do-not-use-in-production"
);

const COOKIE_NAME = "flagmag-token";

// Routes that require authentication
const protectedRoutes = [
    "/players",
    "/admin",
];

// Routes that should redirect to home if already authenticated. "/signup"
// is deliberately excluded — a logged-in viewer can still land there to
// register as a free agent/team, or a logged-in user can make a custom
// payment. The chooser page itself handles the "you're already signed in"
// case in-page rather than via redirect.
const authRoutes = ["/login"];

// Routes that are always public (no auth check needed)
const publicRoutes = [
    "/",
    "/organizations",
    "/api",
];

function isProtected(pathname) {
    return protectedRoutes.some((route) => pathname.startsWith(route));
}

function isAuthRoute(pathname) {
    return authRoutes.some((route) => pathname === route);
}

function isPublic(pathname) {
    return publicRoutes.some((route) => pathname.startsWith(route));
}

async function verifyAuth(request) {
    const token = request.cookies.get(COOKIE_NAME)?.value;
    if (!token) return null;

    try {
        const { payload } = await jwtVerify(token, JWT_SECRET);
        // Same mandatory nightly logout lib/auth.js enforces on every API
        // call — otherwise a pre-midnight token still looks "logged in" here
        // and /login redirects away while every API request rejects it.
        const policy = readSessionPolicy();
        if (policy.enabled && typeof payload.iat === "number"
            && payload.iat * 1000 < lastScheduledLogout(new Date(), policy).getTime()) {
            return null;
        }
        return payload;
    } catch {
        return null;
    }
}

export async function proxy(request, event) {
    const { pathname } = request.nextUrl;

    // Skip middleware for static assets and internal log API
    if (
        pathname.startsWith("/_next") ||
        pathname.startsWith("/assets") ||
        pathname.startsWith("/api/internal/log") ||
        pathname.includes(".")
    ) {
        return NextResponse.next();
    }

    // Pre-launch store gate: store pages 404 for the public. /store-preview
    // renders the store in place and sets a cookie so its own links work.
    const gate = storeGateDecision({
        pathname,
        cookie: request.cookies.get(ACCESS_COOKIE)?.value,
        env: process.env,
    });
    if (gate.action === "notFound") {
        return NextResponse.rewrite(new URL("/store-unavailable", request.url));
    }
    if (gate.action === "preview") {
        const url = request.nextUrl.clone();
        url.pathname = gate.rewriteTo;
        const res = NextResponse.rewrite(url);
        res.cookies.set(ACCESS_COOKIE, ACCESS_COOKIE_VALUE, {
            httpOnly: true,
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production",
            path: "/",
            maxAge: ACCESS_COOKIE_MAX_AGE,
        });
        res.headers.set("Cache-Control", "no-store");
        return res;
    }

    const user = await verifyAuth(request);

    // Protected routes: redirect to login if not authenticated
    if (isProtected(pathname) && !user) {
        const loginUrl = new URL("/login", request.url);
        loginUrl.searchParams.set("redirect", pathname);
        return NextResponse.redirect(loginUrl);
    }

    // Auth routes: redirect to home if already authenticated
    if (isAuthRoute(pathname) && user) {
        return NextResponse.redirect(new URL("/", request.url));
    }

    // Add user info to headers for server components (optional)
    const response = NextResponse.next();
    if (user) {
        response.headers.set("x-user-id", user.id);
        response.headers.set("x-user-role", user.role);
    }

    return response;
}

export const config = {
    matcher: [
        /*
         * Match all request paths except:
         * - _next/static (static files)
         * - _next/image (image optimization files)
         * - favicon.ico (favicon file)
         * - public assets
         */
        "/((?!_next/static|_next/image|favicon.ico|assets/).*)",
    ],
};
