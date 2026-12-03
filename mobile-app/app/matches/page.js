"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AuthProvider, useAuth, loginPath } from "../lib/AuthContext";
import { apiGet } from "../lib/api";
import MobileHeader from "../components/MobileHeader";
import MatchCard from "../components/MatchCard";

const MATCH_TABS = [
    { key: "today", label: "Today" },
    { key: "running", label: "Running" },
    { key: "upcoming", label: "Upcoming" },
    { key: "incomplete", label: "Incomplete" },
    { key: "completed", label: "Completed" },
];

function MatchListContent() {
    const router = useRouter();
    const { user, loading: authLoading, sessionEnded } = useAuth();
    const [activeTab, setActiveTab] = useState("today");
    const [games, setGames] = useState([]);
    const [filteredGames, setFilteredGames] = useState([]);
    const [loadingGames, setLoadingGames] = useState(true);
    const [search, setSearch] = useState("");
    const [showFilter, setShowFilter] = useState(false);
    // The org's seasons, and the selected one's id ("" = every game, only
    // offered to orgs without seasons). Games are fetched one season at a
    // time: since the legacy imports XFlagFootball has ~21k games (~20MB),
    // and asking for all of them took long enough cold (~90s) that the
    // stats app's /api proxy gave up with a plain "Internal Server Error".
    const [seasons, setSeasons] = useState([]);
    const [seasonsLoaded, setSeasonsLoaded] = useState(false);
    const [filterSeason, setFilterSeason] = useState("");
    const [filterLeague, setFilterLeague] = useState("");
    const [filterTeam, setFilterTeam] = useState("");
    const [filterLocation, setFilterLocation] = useState("");
    // Only the latest season request may set `games` — switching seasons
    // quickly must not let a slower, older response overwrite a newer one.
    const latestRequest = useRef(0);

    const orgSlug =
        user?.organization?.slug ||
        Object.values(user?.roleOrganizations || {}).find((o) => o?.slug)?.slug;

    // League names recur across seasons (e.g. "Chino" every summer), so a
    // league picked in one season means nothing in the next.
    const handleSeasonChange = (val) => {
        setFilterSeason(val);
        setFilterLeague("");
    };

    // Redirect if not logged in
    useEffect(() => {
        if (!authLoading && !user) {
            router.push(loginPath("/matches", sessionEnded));
        }
    }, [authLoading, user, router, sessionEnded]);

    // Seasons first: the app opens on the org's default (current) season,
    // else its newest. After that the user picks freely. Keyed on the slug,
    // not `user` — that object is re-fetched whenever the app returns to the
    // foreground, which would snap the picked season back to the default.
    useEffect(() => {
        if (!orgSlug) {
            if (!authLoading) setLoadingGames(false);
            return;
        }
        let cancelled = false;
        (async () => {
            let list = [];
            try {
                const res = await apiGet(`/api/organizations/${orgSlug}/seasons`);
                list = res.data || [];
            } catch (err) {
                // Without seasons the app falls back to the full game list below.
                console.error("[matches] Error fetching seasons:", err);
            }
            if (cancelled) return;
            const initial = list.find((s) => s.isDefault) || list[0];
            // Current season on top; the API orders by creation date, which
            // after the legacy imports is not chronological.
            setSeasons([...list].sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault))));
            setFilterSeason(initial ? String(initial._id) : "");
            setSeasonsLoaded(true);
        })();
        return () => { cancelled = true; };
    }, [orgSlug, authLoading]);

    const fetchGames = useCallback(async () => {
        if (!orgSlug || !seasonsLoaded) return;
        const requestId = ++latestRequest.current;
        setLoadingGames(true);
        try {
            const query = filterSeason ? `?season=${encodeURIComponent(filterSeason)}` : "";
            const res = await apiGet(`/api/organizations/${orgSlug}/games${query}`);
            if (requestId === latestRequest.current) setGames(res.data || []);
        } catch (err) {
            console.error("[matches] Error fetching games:", err);
            if (requestId === latestRequest.current) setGames([]);
        } finally {
            if (requestId === latestRequest.current) setLoadingGames(false);
        }
    }, [orgSlug, seasonsLoaded, filterSeason]);

    useEffect(() => {
        fetchGames();
    }, [fetchGames]);

    // Filter games by tab + search + filters
    useEffect(() => {
        let filtered = [...games];
        // Derive "today" in PDT/PST (America/Los_Angeles) so tab boundaries match the
        // timezone shown to users — not UTC, which flips at 5 PM / 4 PM PDT/PST.
        const now = new Date();
        const todayStr = new Intl.DateTimeFormat("en-CA", {
            timeZone: "America/Los_Angeles",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
        }).format(now); // "YYYY-MM-DD" in LA time
        const today = new Date(todayStr + "T00:00:00Z");
        const tomorrow = new Date(today);
        tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);

        // Tab filter
        if (activeTab === "today") {
            filtered = filtered.filter((g) => {
                const d = new Date(g.date);
                return d >= today && d < tomorrow;
            });
        } else if (activeTab === "running") {
            filtered = filtered.filter((g) => g.status === "in_progress");
        } else if (activeTab === "upcoming") {
            filtered = filtered.filter(
                (g) => g.status === "upcoming" && new Date(g.date) >= tomorrow
            );
        } else if (activeTab === "incomplete") {
            filtered = filtered.filter(
                (g) => g.status === "upcoming" && new Date(g.date) < today
            );
        } else if (activeTab === "completed") {
            filtered = filtered.filter((g) => g.status === "completed");
        }

        // Search filter
        if (search.trim()) {
            const q = search.toLowerCase();
            filtered = filtered.filter(
                (g) =>
                    g.teamA?.name?.toLowerCase().includes(q) ||
                    g.teamB?.name?.toLowerCase().includes(q) ||
                    g.location?.toLowerCase().includes(q) ||
                    g.leagueName?.toLowerCase().includes(q)
            );
        }

        // Dropdown filters (season is applied by the server — see fetchGames)
        if (filterTeam) {
            filtered = filtered.filter(
                (g) =>
                    g.teamA?.name?.toLowerCase() === filterTeam.toLowerCase() ||
                    g.teamB?.name?.toLowerCase() === filterTeam.toLowerCase()
            );
        }
        if (filterLocation) {
            filtered = filtered.filter(
                (g) => g.location?.toLowerCase() === filterLocation.toLowerCase()
            );
        }
        if (filterLeague) {
            filtered = filtered.filter(
                (g) => g.leagueName?.toLowerCase() === filterLeague.toLowerCase()
            );
        }

        setFilteredGames(filtered);
    }, [games, activeTab, search, filterTeam, filterLocation, filterLeague]);

    // Derive unique teams, locations, seasons for filter dropdowns
    const allTeams = [
        ...new Set(
            games.flatMap((g) => [g.teamA?.name, g.teamB?.name]).filter(Boolean)
        ),
    ];
    const allLocations = [
        ...new Set(games.map((g) => g.location).filter(Boolean)),
    ];
    // `games` is already one season's games, so its league names are unambiguous.
    const allLeagueNames = [
        ...new Set(games.map((g) => g.leagueName).filter(Boolean)),
    ];

    if (authLoading) {
        return (
            <div className="wrapper">
                <div className="main-section-wrapper">
                    <div className="loading-spinner" />
                </div>
            </div>
        );
    }

    return (
        <div className="wrapper">
            <div className="main-section-wrapper" style={{ alignItems: "flex-start" }}>
                <MobileHeader />

                {/* Search area */}
                <div className="search-area">
                    <input
                        type="text"
                        placeholder="Search Games..."
                        className="form-control icon-search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                    <button
                        className="filter-btn"
                        onClick={() => setShowFilter(!showFilter)}
                    >
                        <img src="/assets/images/icon-filter.png" alt="Filter" />
                    </button>

                    <div className={`filter-dropdown ${showFilter ? "active" : ""}`}>
                        <div className="filter-dropdown-header">
                            <h4>Filter Games</h4>
                            <button
                                type="button"
                                className="filter-dropdown-close"
                                onClick={() => setShowFilter(false)}
                                aria-label="Close filters"
                            >
                                <i className="fa-solid fa-xmark"></i>
                            </button>
                        </div>
                        <div className="form-group">
                            <label>Season</label>
                            <select
                                className="form-control select-form-control"
                                value={filterSeason}
                                onChange={(e) => handleSeasonChange(e.target.value)}
                            >
                                {/* No "All Seasons" when the org has seasons: that's every
                                    game since 2007 for XFlagFootball (see fetchGames). */}
                                {seasons.length === 0 && <option value="">All Seasons</option>}
                                {seasons.map((s) => (
                                    <option key={s._id} value={String(s._id)}>
                                        {s.name}{s.isDefault ? " (current)" : ""}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="form-group">
                            <label>League</label>
                            <select
                                className="form-control select-form-control"
                                value={filterLeague}
                                onChange={(e) => setFilterLeague(e.target.value)}
                            >
                                <option value="">All Leagues</option>
                                {allLeagueNames.map((l) => (
                                    <option key={l} value={l}>{l}</option>
                                ))}
                            </select>
                        </div>
                        <div className="form-group">
                            <label>Team</label>
                            <select
                                className="form-control select-form-control"
                                value={filterTeam}
                                onChange={(e) => setFilterTeam(e.target.value)}
                            >
                                <option value="">All Teams</option>
                                {allTeams.map((t) => (
                                    <option key={t} value={t}>{t}</option>
                                ))}
                            </select>
                        </div>
                        <div className="form-group">
                            <label>Location</label>
                            <select
                                className="form-control select-form-control"
                                value={filterLocation}
                                onChange={(e) => setFilterLocation(e.target.value)}
                            >
                                <option value="">All Locations</option>
                                {allLocations.map((l) => (
                                    <option key={l} value={l}>{l}</option>
                                ))}
                            </select>
                        </div>
                        <div className="text-center">
                            <button
                                className="btn btn-primary"
                                onClick={() => setShowFilter(false)}
                            >
                                Apply Filters
                            </button>
                        </div>
                    </div>
                </div>

                {/* Tab navigation */}
                <ul className="match-area-nav">
                    {MATCH_TABS.map((tab) => (
                        <li
                            key={tab.key}
                            className={activeTab === tab.key ? "active" : ""}
                            onClick={() => setActiveTab(tab.key)}
                        >
                            <a href="#" onClick={(e) => e.preventDefault()}>
                                {tab.label}
                            </a>
                        </li>
                    ))}
                </ul>

                {/* Match list */}
                <div className="match-list-main-wrap">
                    {loadingGames ? (
                        <div className="loading-spinner" />
                    ) : filteredGames.length === 0 ? (
                        <div className="empty-state">
                            <h5>No games found</h5>
                            <p>
                                {activeTab === "today"
                                    ? "No games scheduled for today."
                                    : activeTab === "running"
                                    ? "No games currently running."
                                    : activeTab === "upcoming"
                                    ? "No upcoming games."
                                    : activeTab === "incomplete"
                                    ? "No incomplete games."
                                    : "No completed games yet."}
                            </p>
                        </div>
                    ) : (
                        <div className="match-box-wrap">
                            {filteredGames.map((game) => (
                                <MatchCard key={game._id} game={game} onGamesChanged={fetchGames} viewOnly={Boolean(user?.viewOnly)} />
                            ))}
                        </div>
                    )}

                    {!user?.viewOnly && (
                        <div className="text-center my-3">
                            <Link href="/matches/create" className="btn btn-primary">
                                Create Game
                            </Link>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default function MatchesPage() {
    return (
        <AuthProvider>
            <MatchListContent />
        </AuthProvider>
    );
}
