"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { useImpersonation } from "@/components/ImpersonationProvider";
import "@/styles/admin.css";
import { uploadImage } from "@/lib/uploadImage";

const ALL_PERMISSIONS = [
    "manage_organizations",
    "organization_view",
    "organization_create",
    "organization_update",
    "organization_delete",
    "manage_seasons",
    "season_view",
    "season_create",
    "season_update",
    "season_delete",
    "manage_schedules",
    "schedule_view",
    "schedule_create",
    "schedule_update",
    "schedule_delete",
    "manage_games",
    "game_view",
    "game_create",
    "game_update",
    "game_delete",
    "manage_players",
    "player_view",
    "player_create",
    "player_update",
    "player_delete",
    "manage_teams",
    "team_view",
    "team_create",
    "team_update",
    "team_delete",
    "manage_users",
    "user_view",
    "user_create",
    "user_update",
    "user_delete",
];

const PERMISSION_COMPATIBILITY = {
    manage_organizations: ["organization_view", "organization_create", "organization_update", "organization_delete"],
    manage_leagues: ["league_view", "league_create", "league_update", "league_delete"],
    manage_seasons: ["season_view", "season_create", "season_update", "season_delete"],
    manage_schedules: ["schedule_view", "schedule_create", "schedule_update", "schedule_delete"],
    manage_games: ["game_view", "game_create", "game_update", "game_delete"],
    manage_players: ["player_view", "player_create", "player_update", "player_delete"],
    manage_teams: ["team_view", "team_create", "team_update", "team_delete"],
    manage_users: ["user_view", "user_create", "user_update", "user_delete"],
};

function hasAccess(user, permission) {
    if (!user) return false;
    if (user.role === "admin") return true;
    if (permission === "view_dashboard") return true;

    const perms = user.permissions || [];
    if (perms.includes(permission)) return true;

    const compatiblePerms = PERMISSION_COMPATIBILITY[permission] || [];
    return compatiblePerms.some((perm) => perms.includes(perm));
}

function hasAnyAccess(user, permissions = []) {
    return permissions.some((permission) => hasAccess(user, permission));
}

const NAV_ITEMS = [
    {
        section: "Overview",
        items: [
            { label: "Dashboard", href: "/admin", icon: "fa-solid fa-chart-pie", perm: "view_dashboard" },
        ],
    },
    {
        section: "League Management",
        items: [
            { label: "Organizations", href: "/admin/organizations", icon: "fa-solid fa-building", perm: "manage_organizations" },
            { label: "Seasons", href: "/admin/seasons", icon: "fa-solid fa-calendar-days", perm: "manage_seasons" },
            // { label: "Schedules", href: "/admin/schedules", icon: "fa-solid fa-calendar-alt", perm: "manage_schedules" },
            // { label: "Teams", href: "/admin/teams", icon: "fa-solid fa-people-group", perm: "manage_teams" },
            // { label: "Players", href: "/admin/players", icon: "fa-solid fa-users", perm: "manage_players" },
            // { label: "Games", href: "/admin/games", icon: "fa-solid fa-football", perm: "manage_games" },
        ],
    },
    {
        section: "Tournament Management",
        items: [
            // { label: "Organizations", href: "/admin/organizations", icon: "fa-solid fa-building", perm: "manage_organizations" },

            // { label: "Leagues", href: "/admin/leagues", icon: "fa-solid fa-trophy", perm: "manage_leagues" },
            // { label: "Teams", href: "/admin/teams", icon: "fa-solid fa-people-group", perm: "manage_teams" },
            // { label: "Free Agents", href: "/admin/free-agents", icon: "fa-solid fa-user-clock", perm: "manage_players" },
            // { label: "Players", href: "/admin/players", icon: "fa-solid fa-users", perm: "manage_players" },
            // { label: "Games", href: "/admin/games", icon: "fa-solid fa-football", perm: "manage_games" },
        ],
    },
    {
        section: "Administration",
        items: [
            { label: "Users", href: "/admin/users", icon: "fa-solid fa-users-gear", perm: "manage_users" },
            // { label: "Permission", href: "/admin/roles", icon: "fa-solid fa-shield-halved", perm: "manage_users" },
            { label: "Amenities", href: "/admin/amenities", icon: "fa-solid fa-list-check", perm: "manage_users" },
            { label: "Registrations", href: "/admin/registrations", icon: "fa-solid fa-clipboard-list", perm: "admin_only" },
            { label: "Trash", href: "/admin/trash", icon: "fa-solid fa-trash-can-arrow-up", perm: "admin_only" },
        ],
    },
    {
        section: "Store",
        items: [
            { label: "Orders", href: "/admin/store/orders", icon: "fa-solid fa-receipt", perm: "admin_only" },
            { label: "Reviews", href: "/admin/store/reviews", icon: "fa-solid fa-star", perm: "admin_only" },
            { label: "Products", href: "/admin/store/products", icon: "fa-solid fa-shirt", perm: "admin_only" },
            { label: "Categories", href: "/admin/store/categories", icon: "fa-solid fa-tags", perm: "admin_only" },
            { label: "Coupons", href: "/admin/store/coupons", icon: "fa-solid fa-ticket", perm: "admin_only" },
            { label: "Store Settings", href: "/admin/store/settings", icon: "fa-solid fa-gear", perm: "admin_only" },
            { label: "Storefronts", href: "/admin/store/storefronts", icon: "fa-solid fa-store", perm: "admin_only" },
        ],
    },
    {
        section: "Settings",
        items: [
            { label: "Site Settings", href: "/admin/site-settings", icon: "fa-solid fa-sliders", perm: "admin_only" },
            { label: "Enquiries", href: "/admin/enquiries", icon: "fa-solid fa-envelope-open-text", perm: "admin_only" },
        ],
    },
];

function getImpersonationNav(orgSlug) {
    return [
        {
            section: "Organization",
            items: [
                { label: "Dashboard", href: `/admin/organizations/${orgSlug}`, icon: "fa-solid fa-chart-pie", perm: "view_dashboard" },
                { label: "Seasons", href: `/admin/organizations/${orgSlug}/seasons`, icon: "fa-solid fa-calendar-check", perm: "manage_seasons" },
                { label: "Schedules", href: `/admin/organizations/${orgSlug}/schedules`, icon: "fa-solid fa-clipboard-list", perm: "manage_schedules" },
                { label: "Games", href: `/admin/organizations/${orgSlug}/games`, icon: "fa-solid fa-football", perm: "manage_games" },
                { label: "Free Agents", href: `/admin/free-agents`, icon: "fa-solid fa-user-clock", perm: "manage_players" },
                { label: "Archive Players", href: `/admin/archive-players`, icon: "fa-solid fa-box-archive", perm: "manage_players" },
                { label: "Players", href: `/admin/organizations/${orgSlug}/players`, icon: "fa-solid fa-users", perm: "manage_players" },
                { label: "Teams", href: `/admin/organizations/${orgSlug}/teams`, icon: "fa-solid fa-people-group", perm: "manage_teams" },
                { label: "Locations", href: `/admin/organizations/${orgSlug}/locations`, icon: "fa-solid fa-map-location-dot", perm: "manage_organizations" },
            ],
        },
        {
            section: "Administration",
            items: [
                { label: "Users", href: `/admin/organizations/${orgSlug}/users`, icon: "fa-solid fa-users-gear", perm: "manage_users" },
            ],
        },
        {
            section: "Settings",
            items: [
                { label: "Organization", href: `/admin/organizations/${orgSlug}/settings`, icon: "fa-solid fa-gear", perm: "manage_organizations" },
            ],
        },
    ];
}

function getOrganizerNav(orgSlug) {
    const nav = [
        {
            section: "Overview",
            items: [
                { label: "Dashboard", href: "/admin", icon: "fa-solid fa-chart-pie", perm: "view_dashboard" },
            ],
        },
        {
            section: "Management",
            items: [
                {
                    label: "Locations",
                    href: "/admin/locations",
                    icon: "fa-solid fa-map-location-dot",
                    perms: ["view_dashboard"],
                },
                {
                    label: "Seasons",
                    href: "/admin/seasons",
                    icon: "fa-solid fa-calendar-check",
                    perms: ["manage_seasons", "season_view", "season_create", "season_update", "season_delete"],
                },
                {
                    label: "Leagues",
                    href: "/admin/leagues",
                    icon: "fa-solid fa-trophy",
                    perms: ["manage_leagues", "league_view", "league_create", "league_update", "league_delete"],
                },
                {
                    label: "Teams",
                    href: "/admin/teams",
                    icon: "fa-solid fa-people-group",
                    perms: ["manage_teams", "team_view", "team_create", "team_update", "team_delete"],
                },
                {
                    label: "Free Agents",
                    href: "/admin/free-agents",
                    icon: "fa-solid fa-user-clock",
                    perms: ["manage_players", "player_view", "player_create", "player_update", "player_delete"],
                },
                {
                    label: "Archive Players",
                    href: "/admin/archive-players",
                    icon: "fa-solid fa-box-archive",
                    perms: ["manage_players", "player_view", "player_update"],
                },
                {
                    label: "Players",
                    href: "/admin/players",
                    icon: "fa-solid fa-users",
                    perms: ["manage_players", "player_view", "player_create", "player_update", "player_delete"],
                },
                {
                    label: "Schedules",
                    href: "/admin/schedules",
                    icon: "fa-solid fa-clipboard-list",
                    perms: ["manage_schedules", "schedule_view", "schedule_create", "schedule_update", "schedule_delete"],
                },
                {
                    label: "Games",
                    href: "/admin/games",
                    icon: "fa-solid fa-football",
                    perms: ["manage_games", "game_view", "game_create", "game_update", "game_delete"],
                },
                {
                    label: "Users",
                    href: "/admin/users",
                    icon: "fa-solid fa-users-gear",
                    perms: ["manage_users", "user_view", "user_create", "user_update", "user_delete"],
                },
            ],
        },
    ];
    if (orgSlug) {
        nav.push({
            section: "Settings",
            items: [
                { label: "Organization", href: "/admin/settings", icon: "fa-solid fa-gear", perm: "view_dashboard" },
                // Same always-visible rule as Organization above — every
                // organizer should see registrations made against their own
                // org, the API scopes the data, not this nav. Kept under
                // Organization/Settings (bottom of the sidebar) rather than
                // Management, since reviewing registrations is closer to an
                // org-admin task than day-to-day league management.
                { label: "Registrations", href: "/admin/registrations", icon: "fa-solid fa-clipboard-list", perm: "view_dashboard" },
            ],
        });
    }
    return nav;
}

export default function AdminLayout({ children, title }) {
    const { user, loading, logout, activeRole, clearActiveRole, setActiveRole, refreshUser } = useAuth();
    const { org: impersonatedOrg, exitImpersonation } = useImpersonation();
    const pathname = usePathname();
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const router = useRouter();
    const [fetchedOrgSlug, setFetchedOrgSlug] = useState(null);
    const [uploadingProfile, setUploadingProfile] = useState(false);
    const fileInputRef = useRef(null);

    const handleProfileUpload = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        setUploadingProfile(true);
        let url;
        try {
            url = await uploadImage(file);
        } catch (error) {
            alert(error.message);
            setUploadingProfile(false);
            if (fileInputRef.current) fileInputRef.current.value = "";
            return;
        }
        try {
            const updateRes = await fetch("/api/user/profile", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ profilePicture: url }),
            });
            const updateData = await updateRes.json();
            if (updateData.success) {
                if (refreshUser) await refreshUser();
            } else {
                alert("Failed to update profile picture: " + updateData.error);
            }
        } catch (error) {
            console.error("Profile picture update error:", error);
            alert("The picture uploaded, but saving it to your profile failed. Please try again.");
        } finally {
            setUploadingProfile(false);
            if (fileInputRef.current) fileInputRef.current.value = "";
        }
    };

    // If organizer has no user.organization, fetch their first org from the API
    const effectiveRole = activeRole || user?.role;
    useEffect(() => {
        if (effectiveRole === "organizer" && !user?.organization?.slug) {
            fetch("/api/organizations")
                .then(r => r.json())
                .then(data => {
                    if (data.success && data.data?.length > 0) {
                        setFetchedOrgSlug(data.data[0].slug);
                    }
                })
                .catch(() => { });
        }
    }, [effectiveRole, user?.organization?.slug]);

    // Active Role Enforcer
    useEffect(() => {
        if (loading || !user) return;
        const userRoles = user.roles?.length ? user.roles : [user.role];
        const dashboardRoles = userRoles.filter((r) => ["admin", "organizer"].includes(r));
        if (dashboardRoles.length === 0) {
            router.replace("/");
        } else if (!dashboardRoles.includes(effectiveRole)) {
            if (dashboardRoles.length === 1) {
                setActiveRole(dashboardRoles[0]);
            } else {
                clearActiveRole();
                router.replace("/admin/select-role");
            }
        }
    }, [user, loading, effectiveRole, router, clearActiveRole, setActiveRole]);

    if (loading) {
        return (
            <div className="admin-wrapper" style={{ alignItems: "center", justifyContent: "center" }}>
                <div style={{ color: "#8b90a0", fontSize: 14 }}>Loading...</div>
            </div>
        );
    }

    if (!user) {
        return (
            <div className="admin-wrapper" style={{ alignItems: "center", justifyContent: "center" }}>
                <div style={{ textAlign: "center", color: "#5a5f72" }}>
                    <i className="fa-solid fa-lock" style={{ fontSize: 40, marginBottom: 16, display: "block" }}></i>
                    <p>Please log in to access the dashboard.</p>
                    <Link href="/login" className="admin-btn admin-btn-primary" style={{ marginTop: 12 }}>
                        Go to Login
                    </Link>
                </div>
            </div>
        );
    }

    const initials = (user.name || "U").split(" ").map(w => w[0]).join("").toUpperCase().slice(0, 2);
    const isImpersonating = !!impersonatedOrg;
    const isOrganizer = effectiveRole === "organizer";
    const userRoles = user.roles?.length ? user.roles : [user.role];
    const dashboardRoles = userRoles.filter((r) => ["admin", "organizer"].includes(r));
    const isMultiRole = dashboardRoles.length > 1;
    const organizerOrg = user.roleOrganizations?.[effectiveRole] || user.organization;
    const orgSlug = organizerOrg?.slug || fetchedOrgSlug;
    const navSections = isImpersonating
        ? getImpersonationNav(impersonatedOrg.slug)
        : isOrganizer
            ? getOrganizerNav(orgSlug)
            : NAV_ITEMS;

    return (
        <div className="admin-wrapper">
            {/* Sidebar */}
            <aside className={`admin-sidebar ${sidebarOpen ? "open" : ""}`}>
                {isImpersonating ? (
                    <div className="admin-sidebar-brand" style={{ cursor: "default" }}>
                        {impersonatedOrg.logo ? (
                            <img src={impersonatedOrg.logo} alt={impersonatedOrg.name} />
                        ) : (
                            <div className="admin-org-initials">
                                {impersonatedOrg.name.split(" ").map(w => w[0]).join("").toUpperCase().slice(0, 2)}
                            </div>
                        )}
                    </div>
                ) : isOrganizer ? (
                    <Link href="/admin" className="admin-sidebar-brand" onClick={() => setSidebarOpen(false)}>
                        {organizerOrg?.logo ? (
                            <img src={organizerOrg.logo} alt={organizerOrg?.name || "Organization"} />
                        ) : organizerOrg?.name ? (
                            <div className="admin-org-initials">
                                {organizerOrg.name.split(" ").map(w => w[0]).join("").toUpperCase().slice(0, 2)}
                            </div>
                        ) : (
                            <img src="/assets/images/logo.png" alt="FlagMag" />
                        )}
                    </Link>
                ) : (
                    <Link href="/admin" className="admin-sidebar-brand" onClick={() => setSidebarOpen(false)}>
                        <img src="/assets/images/logo.png" alt="FlagMag" />
                    </Link>
                )}

                <nav className="admin-sidebar-nav">
                    {navSections.map((section) => {
                        const visibleItems = section.items.filter((item) => {
                            if (item.perms) return hasAnyAccess(user, item.perms);
                            return hasAccess(user, item.perm);
                        });
                        if (visibleItems.length === 0) return null;
                        return (
                            <div className="admin-nav-section" key={section.section}>
                                <div className="admin-nav-section-title">{section.section}</div>
                                {visibleItems.map((item) => {
                                    const targetPath = item.href.split("?")[0];
                                    const isActive = pathname === targetPath;
                                    return (
                                        <Link
                                            key={item.href}
                                            href={item.href}
                                            className={`admin-nav-link ${isActive ? "active" : ""}`}
                                            onClick={() => setSidebarOpen(false)}
                                        >
                                            <i className={item.icon}></i>
                                            {item.label}
                                        </Link>
                                    );
                                })}
                            </div>
                        );
                    })}
                </nav>

                <div className="admin-sidebar-footer">
                    <div className="admin-user-card">
                        <div className="admin-user-avatar" style={{ position: "relative" }}>
                            {user.profilePicture ? (
                                <img 
                                    src={user.profilePicture} 
                                    alt="Profile" 
                                    style={{ width: "100%", height: "100%", borderRadius: "50%", objectFit: "cover" }} 
                                />
                            ) : (
                                initials
                            )}
                            <button
                                onClick={() => fileInputRef.current?.click()}
                                disabled={uploadingProfile}
                                style={{
                                    position: "absolute",
                                    top: -4,
                                    right: -4,
                                    background: "#f43f5e",
                                    color: "white",
                                    border: "none",
                                    borderRadius: "50%",
                                    width: 20,
                                    height: 20,
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    cursor: uploadingProfile ? "not-allowed" : "pointer",
                                    fontSize: 10,
                                    boxShadow: "0 2px 4px rgba(0,0,0,0.2)",
                                    opacity: uploadingProfile ? 0.5 : 1
                                }}
                                title="Change Profile Picture"
                            >
                                <i className={uploadingProfile ? "fa-solid fa-spinner fa-spin" : "fa-solid fa-pencil"}></i>
                            </button>
                            <input
                                type="file"
                                accept="image/*"
                                style={{ display: "none" }}
                                ref={fileInputRef}
                                onChange={handleProfileUpload}
                            />
                        </div>
                        <div className="admin-user-info">
                            <div className="admin-user-name">{user.name}</div>
                            <div className="admin-user-role">{effectiveRole}</div>
                        </div>
                    </div>
                    {isMultiRole && (
                        <button
                            className="admin-nav-link"
                            style={{ marginTop: 8, color: "#a78bfa" }}
                            onClick={() => { clearActiveRole(); router.push("/admin/select-role"); }}
                        >
                            <i className="fa-solid fa-shuffle"></i>
                            Switch Role
                        </button>
                    )}
                    <button
                        className="admin-nav-link"
                        style={{ marginTop: 8, color: "#dc2626" }}
                        onClick={async () => { await logout(); window.location.href = "/login"; }}
                    >
                        <i className="fa-solid fa-right-from-bracket"></i>
                        Logout
                    </button>
                    <Link
                        href="/"
                        className="admin-nav-link"
                        style={{ marginTop: 2 }}
                    >
                        <i className="fa-solid fa-arrow-left"></i>
                        Back to Site
                    </Link>
                </div>
            </aside>

            {/* Backdrop for mobile */}
            {sidebarOpen && (
                <div
                    style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 99 }}
                    onClick={() => setSidebarOpen(false)}
                />
            )}

            {/* Main Content */}
            <main className="admin-main">
                {impersonatedOrg && (
                    <div className="admin-impersonation-banner">
                        <div className="admin-impersonation-inner">
                            <i className="fa-solid fa-user-secret"></i>
                            <span>Impersonation mode for <strong>{impersonatedOrg.name}</strong></span>
                            <button className="admin-impersonation-exit" onClick={() => { exitImpersonation(); window.location.href = "/admin/organizations"; }}>
                                <i className="fa-solid fa-xmark"></i> Exit
                            </button>
                        </div>
                    </div>
                )}
                <header className="admin-topbar">
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <button className="admin-mobile-toggle" onClick={() => setSidebarOpen(!sidebarOpen)}>
                            <i className="fa-solid fa-bars"></i>
                        </button>
                        <h1>{title || "Dashboard"}</h1>
                    </div>
                </header>

                <div className="admin-content">
                    {children}
                </div>
            </main>
        </div>
    );
}

export { hasAccess, hasAnyAccess, ALL_PERMISSIONS };
