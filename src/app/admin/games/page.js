"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import AdminLayout, { hasAccess, hasAnyAccess } from "@/components/AdminLayout";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/AdminToast";
import WeekdayDatePicker from "@/components/WeekdayDatePicker";
import LiveScoreboard from "@/components/LiveScoreboard";
import { MAX_TIMEOUTS_PER_HALF, TimeoutControls, TimeoutPausedBanner } from "@/components/LiveTimeouts";
import LiveGameFooter from "@/components/LiveGameFooter";
import AdminPagination from "@/components/AdminPagination";
import ConfirmModal from "@/components/ConfirmModal";
import { isNoStatsTeamName } from "@/lib/noStatsTeams";
import LeagueTeamsNotice from "@/components/LeagueTeamsNotice";
import { useLeagueTeams } from "@/lib/useLeagueTeams";
import { formatFlagPull, flagPullLabel, flagPullSortValue } from "@/lib/playFormat";

const GAMES_PER_PAGE = 20;
// Minimum players required on each team's roster before a game can be
// started — matches the same limit enforced in the stats app (mobile-app).
const MIN_PLAYERS_TO_START = 4;

const STAT_FIELDS = ["rate", "atts", "comp", "tds", "pct", "xp2", "yards", "ten", "twenty", "forty", "ints", "intOpen", "intXp"];
const STAT_LABELS = { rate: "Rate", atts: "Atts", comp: "Comp", tds: "TDs", pct: "%", xp2: "XP2", yards: "Yards", ten: "10+", twenty: "20+", forty: "40+", ints: "INTs", intOpen: "Int Open", intXp: "Int XP" };

function GameModal({ onClose, onSave, initial, seasons = [], leagues = [], venues = [], pageSelectedSeason = "", pageSelectedLeague = "", scheduleDays = [] }) {
    // Cascading selection state
    const [selectedSeasonId, setSelectedSeasonId] = useState(() => {
        if (initial) {
            const league = leagues.find(l => l._id === initial.league);
            return league?.season?._id || league?.season || "";
        }
        // Pre-populate from page filter
        if (pageSelectedSeason) {
            const league = leagues.find(l => l._id === pageSelectedSeason);
            if (league) return league.season?._id || league.season || "";
            if (seasons.find(s => s._id === pageSelectedSeason)) return pageSelectedSeason;
        }
        // Auto-select the first (default) season
        if (seasons.length > 0) return seasons[0]._id;
        return "";
    });
    const [selectedLeagueId, setSelectedLeagueId] = useState(() => {
        if (initial) return initial.league || "";
        if (pageSelectedLeague) return pageSelectedLeague;
        return "";
    });
    const [selectedVenueName, setSelectedVenueName] = useState(() => {
        if (!initial?.location) return "";
        const loc = initial.location;
        const dashIdx = loc.indexOf(" - ");
        return dashIdx > -1 ? loc.substring(0, dashIdx) : loc;
    });
    const [selectedFieldName, setSelectedFieldName] = useState(() => {
        if (!initial?.location) return "";
        const loc = initial.location;
        const dashIdx = loc.indexOf(" - ");
        return dashIdx > -1 ? loc.substring(dashIdx + 3) : "";
    });

    const [form, setForm] = useState({
        date: initial?.date ? new Date(initial.date).toISOString().split("T")[0] : "",
        time: initial?.time || "",
        teamAName: initial?.teamA?.name || "",
        teamBName: initial?.teamB?.name || "",
        status: initial?.status || "upcoming",
        teamAScore: initial?.teamA?.score ?? "",
        teamBScore: initial?.teamB?.score ?? "",
    });
    const [saving, setSaving] = useState(false);
    const { showError } = useToast();

    // Derived values
    const filteredLeagues = leagues.filter(l => {
        const leagueSeasonId = l.season?._id || l.season;
        return leagueSeasonId === selectedSeasonId;
    });
    const selectedLeague = leagues.find(l => l._id === selectedLeagueId);
    // Only the selected league's teams plus its org's placeholders are
    // fetched (see useLeagueTeams) — not every team in every org.
    const { teams, status: teamsStatus, retry: retryTeams } = useLeagueTeams(selectedLeagueId);
    // Teams assigned to the selected league, plus placeholder (TBD/Winner/
    // bracket-slot) teams when the league allows them — same rule as the
    // schedule builder. Placeholders are org-level and normally have no
    // league membership, so the membership check alone hid them here.
    const leagueTeams = selectedLeagueId
        ? teams.filter(t =>
            (selectedLeague?.allowPlaceholderTeams && t.isPlaceholder) ||
            (t.leagues || []).some(m => String(m.league?._id || m.league || "") === selectedLeagueId))
        : [];
    const leagueVenueNames = selectedLeague?.locations || [];
    const leagueVenues = leagueVenueNames
        .map(name => venues.find(v => v.name.toLowerCase() === name.toLowerCase()))
        .filter(Boolean);
    const selectedVenue = venues.find(v => v.name === selectedVenueName);
    const showFieldDropdown = selectedVenue && selectedVenue.fields && selectedVenue.fields.length > 0;
    const composedLocation = selectedVenueName
        ? (selectedFieldName ? `${selectedVenueName} - ${selectedFieldName}` : selectedVenueName)
        : "";

    // Cascade reset handlers
    const handleSeasonChange = (seasonId) => {
        setSelectedSeasonId(seasonId);
        setSelectedLeagueId("");
        setForm(prev => ({ ...prev, teamAName: "", teamBName: "" }));
        setSelectedVenueName("");
        setSelectedFieldName("");
    };
    const handleLeagueChange = (leagueId) => {
        setSelectedLeagueId(leagueId);
        setForm(prev => ({ ...prev, teamAName: "", teamBName: "" }));
        setSelectedVenueName("");
        setSelectedFieldName("");
    };
    const handleVenueChange = (venueName) => {
        setSelectedVenueName(venueName);
        setSelectedFieldName("");
        const venue = venues.find(v => v.name === venueName);
        if (venue?.fields?.length === 1) setSelectedFieldName(venue.fields[0].name);
    };

    const handleSave = async () => {
        if (!form.date || !form.teamAName || !form.teamBName || !selectedLeagueId) return;

        // Client-side start date check
        if (selectedLeague?.startDate) {
            const gameDate = new Date(form.date + "T00:00:00");
            const startDate = new Date(selectedLeague.startDate);
            startDate.setHours(0, 0, 0, 0);
            if (gameDate < startDate) {
                const formatted = startDate.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
                showError(`Game date cannot be before the league start date (${formatted})`);
                return;
            }
        }

        setSaving(true);
        const teamAObj = leagueTeams.find(t => t.name === form.teamAName);
        const teamBObj = leagueTeams.find(t => t.name === form.teamBName);
        const payload = {
            leagueId: selectedLeagueId,
            date: form.date,
            time: form.time,
            teamA: { name: form.teamAName, logo: teamAObj?.logo || "", score: form.teamAScore !== "" ? Number(form.teamAScore) : null },
            teamB: { name: form.teamBName, logo: teamBObj?.logo || "", score: form.teamBScore !== "" ? Number(form.teamBScore) : null },
            location: composedLocation,
            status: form.status,
        };
        await onSave(payload);
        setSaving(false);
    };

    return (
        <div className="admin-modal-backdrop">
            <div className="admin-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 600 }}>
                <button className="admin-modal-close" onClick={onClose} aria-label="Close">
                    <i className="fa-solid fa-xmark"></i>
                </button>
                <h3 className="admin-modal-title">{initial ? "Edit Game" : "Schedule Game"}</h3>

                {/* Season */}
                <div className="admin-form-group">
                    <label className="admin-form-label">Season *</label>
                    <select className="admin-form-select" value={selectedSeasonId} onChange={e => handleSeasonChange(e.target.value)}>
                        <option value="">Select season...</option>
                        {seasons.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
                    </select>
                </div>

                {/* League */}
                <div className="admin-form-group">
                    <label className="admin-form-label">League *</label>
                    <select className="admin-form-select" value={selectedLeagueId} onChange={e => handleLeagueChange(e.target.value)} disabled={!selectedSeasonId}>
                        <option value="">Select league...</option>
                        {filteredLeagues.map(l => <option key={l._id} value={l._id}>{l.name}</option>)}
                    </select>
                    <LeagueTeamsNotice status={teamsStatus} onRetry={retryTeams} />
                </div>

                {/* Team A & Team B */}
                <div style={{ display: "flex", gap: 12 }}>
                    <div className="admin-form-group" style={{ flex: 1 }}>
                        <label className="admin-form-label">Team A *</label>
                        <select className="admin-form-select" value={form.teamAName} onChange={e => setForm({ ...form, teamAName: e.target.value })} disabled={!selectedLeagueId}>
                            <option value="">Select team...</option>
                            {leagueTeams.filter(t => t.isPlaceholder && t.name !== form.teamBName).length > 0 && (
                                <optgroup label="— Placeholders —">
                                    {leagueTeams.filter(t => t.isPlaceholder && t.name !== form.teamBName).map(t => (
                                        <option key={t._id || t.name} value={t.name}>{t.name}</option>
                                    ))}
                                </optgroup>
                            )}
                            {leagueTeams.filter(t => !t.isPlaceholder && t.name !== form.teamBName).length > 0 && (
                                <optgroup label="— Teams —">
                                    {leagueTeams.filter(t => !t.isPlaceholder && t.name !== form.teamBName).map(t => (
                                        <option key={t._id || t.name} value={t.name}>{t.name}</option>
                                    ))}
                                </optgroup>
                            )}
                        </select>
                    </div>
                    <div className="admin-form-group" style={{ flex: 1 }}>
                        <label className="admin-form-label">Team B *</label>
                        <select className="admin-form-select" value={form.teamBName} onChange={e => setForm({ ...form, teamBName: e.target.value })} disabled={!selectedLeagueId}>
                            <option value="">Select team...</option>
                            {leagueTeams.filter(t => t.isPlaceholder && t.name !== form.teamAName).length > 0 && (
                                <optgroup label="— Placeholders —">
                                    {leagueTeams.filter(t => t.isPlaceholder && t.name !== form.teamAName).map(t => (
                                        <option key={t._id || t.name} value={t.name}>{t.name}</option>
                                    ))}
                                </optgroup>
                            )}
                            {leagueTeams.filter(t => !t.isPlaceholder && t.name !== form.teamAName).length > 0 && (
                                <optgroup label="— Teams —">
                                    {leagueTeams.filter(t => !t.isPlaceholder && t.name !== form.teamAName).map(t => (
                                        <option key={t._id || t.name} value={t.name}>{t.name}</option>
                                    ))}
                                </optgroup>
                            )}
                        </select>
                    </div>
                </div>

                {/* Venue */}
                <div className="admin-form-group">
                    <label className="admin-form-label">Venue</label>
                    <select className="admin-form-select" value={selectedVenueName} onChange={e => handleVenueChange(e.target.value)} disabled={!selectedLeagueId}>
                        <option value="">Select venue...</option>
                        {leagueVenues.map(v => (
                            <option key={v._id} value={v.name}>{v.name}{v.address ? ` — ${v.address}` : ""}</option>
                        ))}
                    </select>
                </div>

                {/* Field (conditional) */}
                {showFieldDropdown && (
                    <div className="admin-form-group">
                        <label className="admin-form-label">Field</label>
                        <select className="admin-form-select" value={selectedFieldName} onChange={e => setSelectedFieldName(e.target.value)}>
                            <option value="">Select field...</option>
                            {selectedVenue.fields.map(f => (
                                <option key={f._id || f.name} value={f.name}>{f.name}</option>
                            ))}
                        </select>
                    </div>
                )}

                {/* Date & Time */}
                <div style={{ display: "flex", gap: 12 }}>
                    <div className="admin-form-group" style={{ flex: 1 }}>
                        <label className="admin-form-label">Date *</label>
                        <WeekdayDatePicker
                            value={form.date}
                            onChange={(d) => setForm({ ...form, date: d })}
                            allowedDays={scheduleDays}
                            placeholder="Select game date…"
                            minDate={selectedLeague?.startDate ? new Date(selectedLeague.startDate).toISOString().split("T")[0] : null}
                        />
                    </div>
                    <div className="admin-form-group" style={{ flex: 1 }}>
                        <label className="admin-form-label">Time</label>
                        <input type="time" className="admin-form-input" value={form.time} onChange={e => setForm({ ...form, time: e.target.value })} />
                    </div>
                </div>

                <div style={{ display: "flex", gap: 10, marginTop: 24, justifyContent: "flex-end" }}>
                    <button className="admin-btn admin-btn-ghost" onClick={onClose}>Cancel</button>
                    <button className="admin-btn admin-btn-primary" onClick={handleSave} disabled={saving || !form.date || !form.teamAName || !form.teamBName || !selectedLeagueId}>
                        {saving ? "Saving..." : initial ? "Save Changes" : "Schedule Game"}
                    </button>
                </div>
            </div>
        </div>
    );
}

function GameStatsModal({ game, teams, onClose }) {
    const { showSuccess, showError } = useToast();
    const [activeTeam, setActiveTeam] = useState(game.teamA.name);
    const [statType, setStatType] = useState("passing");
    const [playerStats, setPlayerStats] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    // Find the Team doc matching the active team name
    const teamDoc = teams.find(t => t.name.toLowerCase() === activeTeam.toLowerCase());
    const teamPlayers = teamDoc?.players || [];

    // Fetch existing stats when team or statType changes
    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        (async () => {
            try {
                const res = await fetch(`/api/games/${game._id}/stats?teamName=${encodeURIComponent(activeTeam)}&statType=${statType}`);
                const data = await res.json();
                const existingStats = data.success ? data.data : [];

                // Build stat rows: one per player on the team
                const rows = teamPlayers.map(p => {
                    const playerId = String(p._id || p);
                    const playerName = p.name || "Unknown";
                    const existing = existingStats.find(s => String(s.player?._id || s.player) === playerId);
                    const row = { player: playerId, playerName };
                    STAT_FIELDS.forEach(f => { row[f] = existing ? (existing[f] ?? 0) : 0; });
                    return row;
                });

                if (!cancelled) setPlayerStats(rows);
            } catch {
                if (!cancelled) setPlayerStats([]);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [activeTeam, statType, game._id, teamPlayers.length]);

    const updateStat = (index, field, value) => {
        setPlayerStats(prev => {
            const next = [...prev];
            next[index] = { ...next[index], [field]: value };
            return next;
        });
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            const res = await fetch(`/api/games/${game._id}/stats`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    teamName: activeTeam,
                    statType,
                    stats: playerStats.map(ps => {
                        const entry = { player: ps.player };
                        STAT_FIELDS.forEach(f => { entry[f] = Number(ps[f]) || 0; });
                        return entry;
                    }),
                }),
            });
            const data = await res.json();
            if (data.success) {
                showSuccess(`Saved ${statType} stats for ${activeTeam}!`);
            } else {
                showError(data.error || "Failed to save stats");
            }
        } catch {
            showError("Failed to save stats");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="admin-modal-backdrop">
            <div className="admin-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 1100, maxHeight: "90vh", overflow: "hidden", display: "flex", flexDirection: "column" }}>
                <button className="admin-modal-close" onClick={onClose} aria-label="Close">
                    <i className="fa-solid fa-xmark"></i>
                </button>
                <h3 className="admin-modal-title" style={{ marginBottom: 16 }}>
                    Game Stats &mdash; {game.teamA.name} vs {game.teamB.name}
                    <span style={{ fontWeight: 400, fontSize: 13, marginLeft: 10, color: "#6b7280" }}>
                        {new Date(game.date.split("T")[0] + "T12:00:00Z").toLocaleDateString()}
                    </span>
                </h3>

                {/* Team toggle + Stat type selector */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", gap: 6 }}>
                        {[game.teamA.name, game.teamB.name].map(tn => (
                            <button
                                key={tn}
                                className={`admin-btn admin-btn-sm ${activeTeam === tn ? "admin-btn-primary" : "admin-btn-ghost"}`}
                                onClick={() => setActiveTeam(tn)}
                            >
                                {tn}
                            </button>
                        ))}
                    </div>
                    <select
                        className="admin-form-select"
                        value={statType}
                        onChange={e => setStatType(e.target.value)}
                        style={{ width: "auto", minWidth: 140 }}
                    >
                        <option value="passing">Passing</option>
                        <option value="rushing">Rushing</option>
                        <option value="receiving">Receiving</option>
                    </select>
                </div>

                {/* Stats table */}
                <div style={{ flex: 1, overflowY: "auto", overflowX: "auto" }}>
                    {!teamDoc ? (
                        <div className="admin-empty" style={{ padding: "30px 0" }}>
                            <i className="fa-solid fa-triangle-exclamation"></i>
                            <p>No matching team found for &ldquo;{activeTeam}&rdquo;. Make sure a team with this name exists in the Teams section.</p>
                        </div>
                    ) : teamPlayers.length === 0 ? (
                        <div className="admin-empty" style={{ padding: "30px 0" }}>
                            <i className="fa-solid fa-users-slash"></i>
                            <p>No players assigned to {activeTeam}. Assign players in the Teams section first.</p>
                        </div>
                    ) : loading ? (
                        <div className="admin-loading">
                            <div className="admin-spinner"></div>
                            Loading stats...
                        </div>
                    ) : (
                        <table className="admin-table" style={{ fontSize: 13 }}>
                            <thead>
                                <tr>
                                    <th style={{ minWidth: 120, position: "sticky", left: 0, background: "#1a1d2d", zIndex: 1 }}>Player</th>
                                    {STAT_FIELDS.map(f => (
                                        <th key={f} style={{ textAlign: "center", minWidth: 60 }}>{STAT_LABELS[f]}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {playerStats.map((ps, i) => (
                                    <tr key={ps.player}>
                                        <td style={{ fontWeight: 600, position: "sticky", left: 0, background: "#12141f", zIndex: 1 }}>{ps.playerName}</td>
                                        {STAT_FIELDS.map(f => (
                                            <td key={f} style={{ padding: 2 }}>
                                                <input
                                                    type="number"
                                                    className="admin-form-input"
                                                    value={ps[f]}
                                                    onChange={e => updateStat(i, f, e.target.value)}
                                                    style={{ width: 60, padding: "4px 6px", fontSize: 12, textAlign: "center" }}
                                                />
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>

                {/* Actions */}
                <div style={{ display: "flex", gap: 10, marginTop: 16, justifyContent: "flex-end", borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 16 }}>
                    <button className="admin-btn admin-btn-ghost" onClick={onClose}>Close</button>
                    {teamDoc && teamPlayers.length > 0 && (
                        <button className="admin-btn admin-btn-primary" onClick={handleSave} disabled={saving}>
                            {saving ? "Saving..." : "Save Stats"}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}

/* ── Play-recording sub-forms for the LiveStatsModal ── */
const PLAY_FORMS = {
    Completion: { fields: ["passer", "receiver", "yards", "points", "flagPull"], label: "Complete Pass" },
    Incompletion: { fields: ["passer"], label: "Incomplete Pass" },
    Interception: { fields: ["passer", "defender", "points", "flagPull"], label: "Interception" },
    Sack: { fields: ["passer", "defender", "safety"], label: "Sack" },
    Fumble: { fields: ["defender", "points", "flagPull"], label: "Fumble" },
    Run: { fields: ["rusher", "yards", "points", "flagPull"], label: "Run" },
};
const POINTS_OPTIONS = ["None", "Touch Down", "1 Pt.", "2 Pt."];
const POINTS_OPTIONS_NO_1PT = ["None", "Touch Down", "2 Pt."];

// Which team each player field is picked from — mirrors resolvePlayPlayerIds
// in src/lib/statsAggregation.js. On interceptions/fumbles the defense has the
// ball on the return, so the flag puller comes from the original offense.
const OFFENSE_FIELDS = ["passer", "receiver", "rusher"];
const FLAG_PULL_BY_OFFENSE = ["Interception", "Fumble"];

function fieldSide(type, field) {
    if (OFFENSE_FIELDS.includes(field)) return "offense";
    if (field === "flagPull" && FLAG_PULL_BY_OFFENSE.includes(type)) return "offense";
    return "defense";
}

// Yards are never negative; blank stays blank so the field can be cleared.
function toNonNegativeYards(value) {
    if (value === "") return "";
    const n = Math.trunc(Number(value));
    return Number.isFinite(n) && n > 0 ? String(n) : "0";
}

const SAFETY_OPTIONS = [
    { value: false, label: "No Safety" },
    { value: true, label: "Safety (+2)" },
];

const blockNonDigitKeys = (e) => {
    if (["-", "+", "e", "E", "."].includes(e.key)) e.preventDefault();
};

function PlayerSelect({ label, value, players, teamName, onChange, flex = "1 1 140px" }) {
    return (
        <div className="admin-form-group" style={{ flex, marginBottom: 0, minWidth: 0 }}>
            {/* One line only — a long team name truncates instead of wrapping and pushing this select below its neighbours. */}
            <label className="admin-form-label" title={teamName ? `${label} (${teamName})` : label} style={{ fontSize: 12, display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {label}
                {teamName && <span style={{ fontWeight: 500, color: "#6b7280", textTransform: "none", marginLeft: 4 }}>({teamName})</span>}
            </label>
            <select className="admin-form-select" style={{ fontSize: 13 }} value={value} onChange={e => onChange(e.target.value)}>
                <option value="">{players.length ? "Select..." : "No active players"}</option>
                {players.map(p => {
                    const jersey = String(p.jerseyNumber ?? "");
                    return (
                        <option key={`${jersey}-${p.playerId}`} value={jersey}>
                            #{jersey}{p.playerName ? ` — ${p.playerName}` : ""}
                        </option>
                    );
                })}
            </select>
        </div>
    );
}

function PlayFormInline({ type, roster, activeTeam, teamNames, onSave, onCancel }) {
    const config = PLAY_FORMS[type];
    const defenseTeam = activeTeam === "A" ? "B" : "A";
    const playersFor = (field) => {
        const side = fieldSide(type, field) === "offense" ? activeTeam : defenseTeam;
        return { players: (side === "A" ? roster.teamA : roster.teamB) || [], teamName: teamNames?.[side] };
    };

    const [form, setForm] = useState({
        passer: "", receiver: "", rusher: "", defender: "",
        yards: "", points: "None", flagPull: "", safety: false,
    });

    const set = (k, v) => setForm(prev => ({ ...prev, [k]: v }));
    const pointsOpts = ["Completion", "Run"].includes(type) ? POINTS_OPTIONS : POINTS_OPTIONS_NO_1PT;
    const playerField = (field, label, flex) => config.fields.includes(field) && (
        <PlayerSelect label={label} value={form[field]} {...playersFor(field)} flex={flex} onChange={v => set(field, v)} />
    );
    const showFlagPull = config.fields.includes("flagPull") && form.points === "None";

    return (
        <div style={{ background: "#f8f9fb", border: "1px solid #e0e3ea", borderRadius: 8, padding: 16, marginTop: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                <h4 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "#1a1d26" }}>{config.label}</h4>
                <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={onCancel} style={{ fontSize: 12 }}>Cancel</button>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                {playerField("passer", "Passer")}
                {playerField("receiver", "Receiver")}
                {playerField("rusher", "Rusher")}
                {playerField("defender", "Defender")}
                {config.fields.includes("yards") && (
                    <div className="admin-form-group" style={{ flex: "0 1 90px", marginBottom: 0 }}>
                        <label className="admin-form-label" style={{ fontSize: 12 }}>Yards</label>
                        <input type="number" min={0} step={1} inputMode="numeric" className="admin-form-input" style={{ fontSize: 13 }} value={form.yards} onKeyDown={blockNonDigitKeys} onChange={e => set("yards", toNonNegativeYards(e.target.value))} />
                    </div>
                )}
                {config.fields.includes("points") && (
                    <div className="admin-form-group" style={{ flex: "1 1 130px", marginBottom: 0 }}>
                        <label className="admin-form-label" style={{ fontSize: 12 }}>Points</label>
                        <select className="admin-form-select" style={{ fontSize: 13 }} value={form.points} onChange={e => {
                            set("points", e.target.value);
                            if (e.target.value !== "None") set("flagPull", "");
                        }}>
                            {pointsOpts.map(o => <option key={o} value={o}>{o}</option>)}
                        </select>
                    </div>
                )}
                {/* Flag pull sits on its own row, below the play details. */}
                {showFlagPull && <div aria-hidden="true" style={{ flexBasis: "100%", height: 0 }} />}
                {showFlagPull && playerField("flagPull", "Flag Pull By", "0 1 280px")}
                {/* Safety choice sits on its own row below the dropdowns; "No Safety" is the default. */}
                {config.fields.includes("safety") && <div aria-hidden="true" style={{ flexBasis: "100%", height: 0 }} />}
                {config.fields.includes("safety") && (
                    <div className="admin-form-group" style={{ marginBottom: 0 }}>
                        <label className="admin-form-label" style={{ fontSize: 12 }}>Result</label>
                        <div role="radiogroup" aria-label="Safety" style={{ display: "flex" }}>
                            {SAFETY_OPTIONS.map((opt, i) => {
                                const selected = form.safety === opt.value;
                                return (
                                    <button
                                        key={opt.label}
                                        type="button"
                                        role="radio"
                                        aria-checked={selected}
                                        onClick={() => set("safety", opt.value)}
                                        style={{
                                            padding: "7px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer",
                                            // Buttons overlap by 1px instead of dropping a border side, so
                                            // only the `border` shorthand is ever set (React warns on mixing).
                                            border: `1px solid ${selected ? "#ff1e00" : "#d0d5dd"}`,
                                            marginLeft: i > 0 ? -1 : 0,
                                            position: "relative",
                                            zIndex: selected ? 1 : 0,
                                            borderRadius: i === 0 ? "6px 0 0 6px" : "0 6px 6px 0",
                                            background: selected ? "#ff1e00" : "#fff",
                                            color: selected ? "#fff" : "#4b5563",
                                        }}
                                    >
                                        {opt.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
            <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}>
                <button className="admin-btn admin-btn-primary admin-btn-sm" onClick={() => onSave(form)}>
                    Save Play
                </button>
            </div>
        </div>
    );
}

function LiveStatsModal({ game, onClose, onGameUpdate }) {
    const { showSuccess, showError } = useToast();
    const [activeTeam, setActiveTeam] = useState("A");
    const [half, setHalf] = useState("1st");
    const [timeoutsA, setTimeoutsA] = useState(0);
    const [timeoutsB, setTimeoutsB] = useState(0);
    const [currentPlay, setCurrentPlay] = useState(null);
    const [liveGame, setLiveGame] = useState(game);
    const [roster, setRoster] = useState({ teamA: [], teamB: [] });
    const [persistedPlays, setPersistedPlays] = useState([]);
    const [loadingPlays, setLoadingPlays] = useState(true);
    const [editingPlayId, setEditingPlayId] = useState(null);
    const [editForm, setEditForm] = useState({});
    const [savingEdit, setSavingEdit] = useState(false);
    const [activeTab, setActiveTab] = useState("record"); // "record" or "plays"
    const [sortColumn, setSortColumn] = useState("index"); // Default sort by # (index)
    const [sortDirection, setSortDirection] = useState("asc"); // "asc" or "desc"
    // Taking a timeout pauses stat recording until the statistician explicitly
    // resumes — same behavior as the stats app: no further action, offense
    // switch, or timeout can be logged while paused.
    const [isPaused, setIsPaused] = useState(false);
    const [pausedBy, setPausedBy] = useState(null); // { teamName, used } for the paused banner
    const [showForfeitConfirm, setShowForfeitConfirm] = useState(false);
    const [showNoStatsPrompt, setShowNoStatsPrompt] = useState(false);
    const [forfeiting, setForfeiting] = useState(false);
    // No Stats Game — "Yes" branch: pick a stand-in team to replace the
    // forfeiting side so its real opponent can still rack up game reps/stats.
    const [showSubstituteChoice, setShowSubstituteChoice] = useState(false);
    const [showTeamPicker, setShowTeamPicker] = useState(false);
    const [leagueTeams, setLeagueTeams] = useState([]);
    const [loadingLeagueTeams, setLoadingLeagueTeams] = useState(false);
    const [selectedSubTeamId, setSelectedSubTeamId] = useState("");
    const [applyingSubstitute, setApplyingSubstitute] = useState(false);
    const [showResetConfirm, setShowResetConfirm] = useState(false);
    const [resetting, setResetting] = useState(false);

    const teamAScore = liveGame.teamA?.score ?? 0;
    const teamBScore = liveGame.teamB?.score ?? 0;

    // Derived straight from the persisted play log (not a separate counter)
    // so the count is always correct even after reopening the modal or
    // editing/deleting a logged timeout — max 3 per team per half.
    const timeoutsCountA = persistedPlays.filter((p) => p.type === "timeout" && p.activeTeam === "A" && p.half === half).length;
    const timeoutsCountB = persistedPlays.filter((p) => p.type === "timeout" && p.activeTeam === "B" && p.half === half).length;

    useEffect(() => {
        (async () => {
            try {
                const res = await fetch(`/api/games/${game._id}/roster`);
                const data = await res.json();
                if (data.success && data.data) setRoster(data.data);
            } catch { /* ignore */ }
        })();
    }, [game._id]);

    const fetchPlays = useCallback(async () => {
        try {
            const res = await fetch(`/api/games/${game._id}/plays`);
            const data = await res.json();
            if (data.success) setPersistedPlays(data.data);
        } catch { /* ignore */ }
        finally { setLoadingPlays(false); }
    }, [game._id]);

    useEffect(() => { fetchPlays(); }, [fetchPlays]);

    const refreshGame = async () => {
        try {
            const res = await fetch(`/api/games/${game._id}`);
            const data = await res.json();
            if (data.success) setLiveGame(data.data);
        } catch { /* ignore */ }
    };

    // Score is derived server-side from ptsAdded/targetTeam via an atomic
    // increment on save (see incTeamScore in the plays API route) — it must
    // never also be set here from local score state. Doing both doubled every
    // recorded point (this is what caused the North Park playoff scores to
    // come in exactly 2x the sum of the recorded plays).
    const persistPlay = async (playType, logEntry, playData) => {
        try {
            await fetch(`/api/games/${game._id}/plays`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    type: playType,
                    activeTeam: logEntry.activeTeam,
                    teamName: logEntry.team,
                    half: logEntry.half,
                    passer: playData.passer || "",
                    receiver: playData.receiver || "",
                    rusher: playData.rusher || "",
                    defender: playData.defender || "",
                    flagPull: playData.flagPull || "",
                    yards: Math.max(0, Number(playData.yards) || 0),
                    points: playData.points || "",
                    safety: Boolean(playData.safety),
                    ptsAdded: logEntry.ptsAdded,
                    targetTeam: logEntry.targetTeam,
                }),
            });
            fetchPlays();
            refreshGame();
        } catch (err) {
            console.error("Failed to persist play:", err);
        }
    };

    const handlePlaySave = (type, data) => {
        let ptsToAdd = 0;
        let targetTeam = activeTeam;

        if (type === "Completion" || type === "Run") {
            if (data.points === "Touch Down") ptsToAdd = 6;
            if (data.points === "1 Pt.") ptsToAdd = 1;
            if (data.points === "2 Pt.") ptsToAdd = 2;
            if (data.flagPull && data.flagPull.trim() !== "") ptsToAdd = 0;
        } else if (type === "Fumble" || type === "Interception") {
            if (data.points === "Touch Down") ptsToAdd = 6;
            if (data.points === "2 Pt.") ptsToAdd = 2;
            if (data.flagPull && data.flagPull.trim() !== "") ptsToAdd = 0;
            targetTeam = activeTeam === "A" ? "B" : "A";
        } else if (type === "Sack") {
            if (data.safety) ptsToAdd = 2;
            targetTeam = activeTeam === "A" ? "B" : "A";
        }

        const teamName = activeTeam === "A" ? liveGame.teamA.name : liveGame.teamB.name;
        const logEntry = {
            activeTeam,
            team: teamName,
            half,
            ptsAdded: ptsToAdd,
            targetTeam,
        };

        persistPlay(type.toLowerCase(), logEntry, data);
        setCurrentPlay(null);
        showSuccess(`${type} recorded for ${teamName}`);
    };

    // Max 3 timeouts per team per half — same limit and per-half reset as
    // the stats app. Logged as a real play (type: "timeout") so it shows up
    // in the Game Plays list alongside every other recorded play.
    const handleTimeout = async (team) => {
        if (isPaused) {
            showError("Resume the game first");
            return;
        }
        const count = team === "A" ? timeoutsCountA : timeoutsCountB;
        const teamName = team === "A" ? liveGame.teamA.name : liveGame.teamB.name;
        if (count >= MAX_TIMEOUTS_PER_HALF) {
            showError(`${teamName} has no timeouts left this half`);
            return;
        }
        try {
            const res = await fetch(`/api/games/${game._id}/plays`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ type: "timeout", activeTeam: team, teamName, half }),
            });
            const data = await res.json();
            if (!data.success) { showError(data.error || "Failed to record timeout"); return; }
            fetchPlays();
            setCurrentPlay(null);
            setIsPaused(true);
            setPausedBy({ teamName, used: count + 1 });
            showSuccess(`Timeout taken by ${teamName} — ${MAX_TIMEOUTS_PER_HALF - count - 1} of ${MAX_TIMEOUTS_PER_HALF} left this half`);
        } catch {
            showError("Failed to record timeout");
        }
    };

    const handleResume = () => {
        setIsPaused(false);
        setPausedBy(null);
        showSuccess("Game resumed");
    };

    const handleStartGame = async () => {
        try {
            if (liveGame.status === "upcoming") {
                await fetch(`/api/games/${game._id}`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ status: "in_progress" }),
                });
                showSuccess("Game started!");
                refreshGame();
                if (onGameUpdate) onGameUpdate();
            }
        } catch { showError("Failed to start game"); }
    };

    const handleCompleteGame = async () => {
        if (!confirm("Are you sure you want to mark this game as completed?")) return;
        try {
            const payload = { status: "completed" };
            // No Stats Game wrap-up: put the real (forfeiting) team's name back
            // in this slot and force its score to 0 — the stand-in's own score
            // never counts, no matter what it actually was.
            if (liveGame.noStatsSide && liveGame.noStatsOriginalTeam?.name) {
                const side = liveGame.noStatsSide;
                payload[side === "A" ? "teamA" : "teamB"] = {
                    name: liveGame.noStatsOriginalTeam.name,
                    logo: liveGame.noStatsOriginalTeam.logo || "",
                    score: 0,
                };
            }
            await fetch(`/api/games/${game._id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            showSuccess("Game completed!");
            refreshGame();
            if (onGameUpdate) onGameUpdate();
        } catch { showError("Failed to complete game"); }
    };

    const handleCancelGame = async () => {
        if (!confirm("Are you sure you want to cancel this game? This cannot be undone.")) return;
        try {
            await fetch(`/api/games/${game._id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: "cancelled" }),
            });
            showSuccess("Game cancelled.");
            refreshGame();
            if (onGameUpdate) onGameUpdate();
        } catch { showError("Failed to cancel game"); }
    };

    // Forfeit hands the currently-selected offense's opponent a 6-0 win —
    // matches the stats app's forfeit logic exactly (same field, same math).
    const forfeitingTeamName = activeTeam === "A" ? liveGame.teamA?.name : liveGame.teamB?.name;
    const forfeitScoreA = activeTeam === "A" ? 0 : 6;
    const forfeitScoreB = activeTeam === "B" ? 0 : 6;

    // Step 1: "Yes, Forfeit" doesn't apply anything yet — it just moves to the
    // No Stats Game question, which decides how the forfeit actually gets
    // recorded.
    const handleForfeitConfirmed = () => {
        setShowForfeitConfirm(false);
        setShowNoStatsPrompt(true);
    };

    // Step 2, "No" — apply the forfeit result directly: mark the game
    // completed with the 0-6 score, no plays recorded, standings update from
    // the score alone.
    const applyForfeitNoStats = async () => {
        setForfeiting(true);
        try {
            const res = await fetch(`/api/games/${game._id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    status: "completed",
                    "teamA.score": forfeitScoreA,
                    "teamB.score": forfeitScoreB,
                }),
            });
            const data = await res.json();
            if (!data.success) { showError(data.error || "Failed to forfeit game"); return; }
            showSuccess("Game forfeited and completed");
            setShowNoStatsPrompt(false);
            refreshGame();
            if (onGameUpdate) onGameUpdate();
        } catch {
            showError("Failed to forfeit game");
        } finally {
            setForfeiting(false);
        }
    };

    // Step 2, "Yes" — move to the substitute-vs-placeholder choice instead of
    // applying anything yet.
    const applyForfeitWithNoStatsGame = () => {
        setShowNoStatsPrompt(false);
        setShowSubstituteChoice(true);
    };

    const loadLeagueTeams = async () => {
        if (leagueTeams.length > 0 || loadingLeagueTeams) return;
        setLoadingLeagueTeams(true);
        try {
            const res = await fetch(`/api/leagues/${liveGame.league}/teams`);
            const data = await res.json();
            if (data.success) setLeagueTeams(data.data);
            else showError(data.error || "Failed to load teams");
        } catch {
            showError("Failed to load teams");
        } finally {
            setLoadingLeagueTeams(false);
        }
    };

    const openTeamPicker = () => {
        setShowSubstituteChoice(false);
        setShowTeamPicker(true);
        loadLeagueTeams();
    };

    // "NO STATS placeholder" isn't specified/built yet.
    const applyNoStatsPlaceholder = () => {
        showError("The NO STATS placeholder option isn't set up yet.");
    };

    const forfeitedSideTeam = activeTeam === "A"
        ? { name: liveGame.teamA?.name, logo: liveGame.teamA?.logo || "" }
        : { name: liveGame.teamB?.name, logo: liveGame.teamB?.logo || "" };

    // "<Team> STATS" twins are league members too — never offer one as a
    // stand-in (the server rejects it; see noStatsTeams.js).
    const availableSubTeams = leagueTeams.filter(
        (t) => t.name !== liveGame.teamA?.name && t.name !== liveGame.teamB?.name && !isNoStatsTeamName(t.name)
    );

    const closeSubstituteFlow = () => {
        setShowSubstituteChoice(false);
        setShowTeamPicker(false);
        setSelectedSubTeamId("");
    };

    // Replace the forfeiting side with the chosen stand-in and start the No
    // Stats Game — the game plays out live so the real opponent gets stats,
    // but Game.noStatsSide marks this side so its plays never count (see
    // statsAggregation.js), and the score gets reverted/zeroed when the game
    // is later completed (see handleCompleteGame).
    const applySubstituteTeam = async () => {
        const chosen = availableSubTeams.find((t) => t._id === selectedSubTeamId);
        if (!chosen) return;
        const side = activeTeam;
        setApplyingSubstitute(true);
        try {
            const res = await fetch(`/api/games/${game._id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    status: "in_progress",
                    noStatsSide: side,
                    noStatsOriginalTeam: { name: forfeitedSideTeam.name, logo: forfeitedSideTeam.logo },
                    [side === "A" ? "teamA" : "teamB"]: { name: chosen.name, logo: chosen.logo || "", score: 0 },
                }),
            });
            const data = await res.json();
            if (!data.success) { showError(data.error || "Failed to schedule the No Stats Game"); return; }
            showSuccess(`No Stats Game started against ${chosen.name}`);
            closeSubstituteFlow();
            refreshGame();
            if (onGameUpdate) onGameUpdate();
        } catch {
            showError("Failed to schedule the No Stats Game");
        } finally {
            setApplyingSubstitute(false);
        }
    };

    const handleResetStats = async () => {
        setResetting(true);
        try {
            const res = await fetch(`/api/games/${game._id}/reset`, { method: "POST" });
            const data = await res.json();
            if (!data.success) { showError(data.error || "Failed to reset game"); return; }
            showSuccess("Game reset to initial state");
            setShowResetConfirm(false);
            setPersistedPlays([]);
            setCurrentPlay(null);
            setHalf("1st");
            setTimeoutsA(0);
            setTimeoutsB(0);
            setIsPaused(false);
            setPausedBy(null);
            refreshGame();
            if (onGameUpdate) onGameUpdate();
        } catch {
            showError("Failed to reset game");
        } finally {
            setResetting(false);
        }
    };

    const handleDeletePlay = async (playId) => {
        if (!confirm("Delete this play?")) return;
        try {
            const res = await fetch(`/api/games/${game._id}/plays?playId=${playId}`, { method: "DELETE" });
            const data = await res.json();
            if (data.success) {
                showSuccess("Play deleted");
                fetchPlays();
                refreshGame();
            } else { showError(data.error || "Failed to delete play"); }
        } catch { showError("Failed to delete play"); }
    };

    const startEditPlay = (play) => {
        setEditingPlayId(play._id);
        setEditForm({
            type: play.type,
            activeTeam: play.activeTeam,
            teamName: play.teamName,
            half: play.half,
            passer: play.passer || "",
            receiver: play.receiver || "",
            rusher: play.rusher || "",
            defender: play.defender || "",
            flagPull: play.flagPull || "",
            yards: play.yards || 0,
            points: play.points || "",
            safety: play.safety || false,
        });
    };

    const handleSaveEdit = async () => {
        setSavingEdit(true);
        try {
            const res = await fetch(`/api/games/${game._id}/plays?playId=${editingPlayId}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(editForm),
            });
            const data = await res.json();
            if (data.success) {
                showSuccess("Play updated");
                setEditingPlayId(null);
                fetchPlays();
            } else { showError(data.error || "Failed to update play"); }
        } catch { showError("Failed to update play"); }
        finally { setSavingEdit(false); }
    };

    const rosterPlayersA = roster.teamA || [];
    const rosterPlayersB = roster.teamB || [];
    const allPlayerNames = [...rosterPlayersA, ...rosterPlayersB].map(p => p.name || p.jerseyNumber || "Unknown");

    const statActions = [
        { icon: "fa-solid fa-bullseye", label: "Completion", action: "Completion" },
        { icon: "fa-solid fa-xmark", label: "Incompletion", action: "Incompletion" },
        { icon: "fa-solid fa-hand", label: "Interception", action: "Interception" },
        { icon: "fa-solid fa-down-long", label: "Sack", action: "Sack" },
        { icon: "fa-solid fa-football", label: "Fumble", action: "Fumble" },
        { icon: "fa-solid fa-person-running", label: "Run", action: "Run" },
    ];

    const playTypeLabel = (type) => {
        const map = { completion: "Completion", incomplete: "Incompletion", interception: "Interception", sack: "Sack", fumble: "Fumble", run: "Run", timeout: "Timeout" };
        return map[type] || type;
    };

    const describePlayStat = (play) => {
        switch (play.type) {
            case "completion": return `${play.yards || 0}yd P:${play.passer || "?"} R:${play.receiver || "?"}`;
            case "incomplete": return `P:${play.passer || "?"}`;
            case "interception": return `P:${play.passer || "?"} D:${play.defender || "?"}`;
            case "sack": return `P:${play.passer || "?"} D:${play.defender || "?"}${play.safety ? " (Safety)" : ""}`;
            case "fumble": return `D:${play.defender || "?"}`;
            case "run": return `${play.yards || 0}yd R:${play.rusher || "?"}`;
            case "timeout": return "—";
            default: return play.type;
        }
    };

    const playDescription = (play) => {
        const base = describePlayStat(play);
        const fp = formatFlagPull(play, roster);
        return fp ? `${base} · ${fp}` : base;
    };

    const handleSortClick = (column) => {
        if (sortColumn === column) {
            setSortDirection(sortDirection === "asc" ? "desc" : "asc");
        } else {
            setSortColumn(column);
            setSortDirection("asc");
        }
    };

    const getSortedPlays = () => {
        const sorted = persistedPlays.map((play, originalIdx) => ({
            ...play,
            __originalIdx: originalIdx + 1
        }));

        sorted.sort((a, b) => {
            let aVal, bVal;

            if (sortColumn === "index") {
                aVal = a.__originalIdx;
                bVal = b.__originalIdx;
            } else if (sortColumn === "type") {
                aVal = a.type;
                bVal = b.type;
            } else if (sortColumn === "team") {
                aVal = a.teamName;
                bVal = b.teamName;
            } else if (sortColumn === "half") {
                aVal = a.half === "2nd" ? 1 : 0;
                bVal = b.half === "2nd" ? 1 : 0;
            } else if (sortColumn === "yards") {
                aVal = Number(a.yards) || 0;
                bVal = Number(b.yards) || 0;
            } else if (sortColumn === "flagPull") {
                aVal = flagPullSortValue(a);
                bVal = flagPullSortValue(b);
            } else if (sortColumn === "points") {
                const pointMap = { "None": 0, "Touch Down": 6, "1 Pt.": 1, "2 Pt.": 2 };
                aVal = pointMap[a.points] ?? 0;
                bVal = pointMap[b.points] ?? 0;
            }

            if (typeof aVal === "string") {
                aVal = aVal.toLowerCase();
                bVal = bVal.toLowerCase();
                return sortDirection === "asc" ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
            }
            return sortDirection === "asc" ? aVal - bVal : bVal - aVal;
        });
        return sorted;
    };

    const sortIndicator = (column) => {
        if (sortColumn !== column) return null;
        return sortDirection === "asc" ? " ↑" : " ↓";
    };

    const renderSortHeader = (label, column) => (
        <div style={{ display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
            {label}
            {sortColumn === column ? (
                <i
                    className={`fa-solid ${sortDirection === "asc" ? "fa-arrow-up" : "fa-arrow-down"}`}
                    style={{ fontSize: 14, color: "#ff1e00" }}
                ></i>
            ) : (
                <i className="fa-solid fa-sort" style={{ fontSize: 14, color: "#d1d5db" }} ></i>
            )}
        </div>
    );

    return (
        <div className="admin-modal-backdrop">
            <div className="admin-modal live-stats-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 900, maxHeight: "90vh", overflow: "hidden", display: "flex", flexDirection: "column" }}>
                <button className="admin-modal-close" onClick={onClose} aria-label="Close">
                    <i className="fa-solid fa-xmark"></i>
                </button>
                {/* Header */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, paddingRight: 40 }}>
                    <h3 className="admin-modal-title" style={{ margin: 0 }}>
                        Live Stats — {liveGame.teamA.name} vs {liveGame.teamB.name}
                    </h3>
                    <span className={`admin-badge ${liveGame.status === "completed" ? "player" : liveGame.status === "in_progress" ? "organizer" : liveGame.status === "cancelled" ? "danger" : ""}`}>
                        {liveGame.status}
                    </span>
                </div>

                {/* Score display */}
                <LiveScoreboard
                    teamA={liveGame.teamA}
                    teamB={liveGame.teamB}
                    teamAScore={teamAScore}
                    teamBScore={teamBScore}
                    activeTeam={activeTeam}
                    half={half}
                />

                {/* Tabs: Record Stats | Game Plays */}
                <div style={{ display: "flex", gap: 0, marginBottom: 12, borderBottom: "2px solid #e8eaef" }}>
                    <button
                        onClick={() => setActiveTab("record")}
                        style={{ padding: "8px 20px", fontSize: 13, fontWeight: 600, border: "none", background: "none", cursor: "pointer", color: activeTab === "record" ? "#ff1e00" : "#374151", borderBottom: activeTab === "record" ? "2px solid #ff1e00" : "2px solid transparent", marginBottom: -2 }}
                    >
                        <i className="fa-solid fa-plus-circle" style={{ marginRight: 6 }}></i>Record Stats
                    </button>
                    <button
                        onClick={() => setActiveTab("plays")}
                        style={{ padding: "8px 20px", fontSize: 13, fontWeight: 600, border: "none", background: "none", cursor: "pointer", color: activeTab === "plays" ? "#ff1e00" : "#374151", borderBottom: activeTab === "plays" ? "2px solid #ff1e00" : "2px solid transparent", marginBottom: -2 }}
                    >
                        <i className="fa-solid fa-list" style={{ marginRight: 6 }}></i>Game Plays ({persistedPlays.length})
                    </button>
                </div>

                <div style={{ flex: 1, overflowY: "auto" }}>
                    {/* ──── Record Stats Tab ──── */}
                    {activeTab === "record" && (
                        <>
                            {/* Active team selector + half */}
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
                                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                                    <span style={{ fontSize: 13, fontWeight: 600, color: "#1f2330", marginRight: 4 }}>Offense:</span>
                                    <button className={`admin-btn admin-btn-sm ${activeTeam === "A" ? "admin-btn-primary" : "admin-btn-ghost"}`} onClick={() => { if (isPaused) { showError("Resume the game first"); return; } setActiveTeam("A"); }}>
                                        {liveGame.teamA.name}
                                    </button>
                                    <button className={`admin-btn admin-btn-sm ${activeTeam === "B" ? "admin-btn-primary" : "admin-btn-ghost"}`} onClick={() => { if (isPaused) { showError("Resume the game first"); return; } setActiveTeam("B"); }}>
                                        {liveGame.teamB.name}
                                    </button>
                                </div>

                                <div style={{ display: "flex", gap: 0 }}>
                                    <button
                                        onClick={() => setHalf("1st")}
                                        style={{ padding: "4px 14px", fontSize: 12, fontWeight: 600, border: "1px solid #d0d5dd", borderRadius: "6px 0 0 6px", cursor: "pointer", background: half === "1st" ? "#ff1e00" : "#fff", color: half === "1st" ? "#fff" : "#1f2330" }}
                                    >1st Half</button>
                                    <button
                                        onClick={() => setHalf("2nd")}
                                        style={{ padding: "4px 14px", fontSize: 12, fontWeight: 600, border: "1px solid #d0d5dd", borderLeft: "none", borderRadius: "0 6px 6px 0", cursor: "pointer", background: half === "2nd" ? "#ff1e00" : "#fff", color: half === "2nd" ? "#fff" : "#1f2330" }}
                                    >2nd Half</button>
                                </div>
                            </div>

                            {/* Start game button if upcoming */}
                            {liveGame.status === "upcoming" && (
                                <div style={{ textAlign: "center", padding: "12px 0" }}>
                                    <button className="admin-btn admin-btn-danger" onClick={handleStartGame}>
                                        <i className="fa-solid fa-play"></i> Start Game
                                    </button>
                                </div>
                            )}

                            {/* Timeouts — max 3 per team per half; taking one pauses recording */}
                            {liveGame.status !== "upcoming" && (
                                <TimeoutControls
                                    teams={[
                                        { key: "A", name: liveGame.teamA.name, used: timeoutsCountA },
                                        { key: "B", name: liveGame.teamB.name, used: timeoutsCountB },
                                    ]}
                                    disabled={isPaused}
                                    onTimeout={handleTimeout}
                                />
                            )}

                            {/* While paused every action below is locked until Resume Game
                                (modal footer) is pressed, same as the stats app */}
                            {isPaused && <TimeoutPausedBanner teamName={pausedBy?.teamName} used={pausedBy?.used} />}

                            {/* Stat action buttons */}
                            {liveGame.status !== "upcoming" && (
                                <div style={isPaused ? { opacity: 0.4, pointerEvents: "none" } : undefined}>
                                    <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 8, marginBottom: 12 }}>
                                        {statActions.map(sa => (
                                            <button
                                                key={sa.action}
                                                className={`admin-btn admin-btn-sm ${currentPlay === sa.action ? "admin-btn-primary" : "admin-btn-ghost"}`}
                                                onClick={() => setCurrentPlay(currentPlay === sa.action ? null : sa.action)}
                                                style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, padding: "10px 4px", fontSize: 11 }}
                                            >
                                                <i className={sa.icon} style={{ fontSize: 16 }}></i>
                                                {sa.label}
                                            </button>
                                        ))}
                                    </div>

                                    {currentPlay && (
                                        <PlayFormInline
                                            key={`${currentPlay}-${activeTeam}`}
                                            type={currentPlay}
                                            roster={roster}
                                            teamNames={{ A: liveGame.teamA.name, B: liveGame.teamB.name }}
                                            activeTeam={activeTeam}
                                            onSave={(data) => handlePlaySave(currentPlay, data)}
                                            onCancel={() => setCurrentPlay(null)}
                                        />
                                    )}
                                </div>
                            )}
                        </>
                    )}

                    {/* ──── Game Plays Tab ──── */}
                    {activeTab === "plays" && (
                        <div>
                            {loadingPlays ? (
                                <div className="admin-loading"><div className="admin-spinner"></div>Loading plays...</div>
                            ) : persistedPlays.length === 0 ? (
                                <div className="admin-empty" style={{ padding: "30px 0" }}>
                                    <i className="fa-solid fa-clipboard"></i>
                                    <p>No plays recorded for this game yet.</p>
                                </div>
                            ) : (
                                <div style={{ border: "1px solid #e8eaef", borderRadius: 6, overflow: "hidden" }}>
                                    <table className="admin-table" style={{ fontSize: 12, marginBottom: 0 }}>
                                        <thead>
                                            <tr>
                                                <th style={{ width: 45, cursor: "pointer", whiteSpace: "nowrap" }} onClick={() => handleSortClick("index")}>{renderSortHeader("#", "index")}</th>
                                                <th style={{ width: 95, cursor: "pointer", whiteSpace: "nowrap" }} onClick={() => handleSortClick("type")}>{renderSortHeader("Type", "type")}</th>
                                                <th style={{ minWidth: 160 }}>Details</th>
                                                <th style={{ width: 90, cursor: "pointer", whiteSpace: "nowrap" }} onClick={() => handleSortClick("flagPull")}>{renderSortHeader("FP", "flagPull")}</th>
                                                <th style={{ width: 110, cursor: "pointer", whiteSpace: "nowrap" }} onClick={() => handleSortClick("team")}>{renderSortHeader("Team", "team")}</th>
                                                <th style={{ width: 60, cursor: "pointer", whiteSpace: "nowrap" }} onClick={() => handleSortClick("half")}>{renderSortHeader("Half", "half")}</th>
                                                <th style={{ width: 50, textAlign: "center", cursor: "pointer", whiteSpace: "nowrap" }} onClick={() => handleSortClick("yards")}>{renderSortHeader("Yds", "yards")}</th>
                                                <th style={{ width: 90, cursor: "pointer", whiteSpace: "nowrap" }} onClick={() => handleSortClick("points")}>{renderSortHeader("Points", "points")}</th>
                                                <th style={{ width: 100, textAlign: "center" }}>Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {getSortedPlays().map((play, idx) => (
                                                editingPlayId === play._id ? (
                                                    <tr key={play._id} style={{ background: "#fffbe6" }}>
                                                        <td>{play.__originalIdx}</td>
                                                        <td>
                                                            <select style={{ fontSize: 12, padding: "2px 4px", border: "1px solid #d0d5dd", borderRadius: 4 }} value={editForm.type} onChange={e => setEditForm(prev => ({ ...prev, type: e.target.value }))}>
                                                                {["completion", "incomplete", "interception", "sack", "fumble", "run", "timeout"].map(t => (
                                                                    <option key={t} value={t}>{playTypeLabel(t)}</option>
                                                                ))}
                                                            </select>
                                                        </td>
                                                        <td>
                                                            <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                                                                {["completion", "incomplete", "interception", "sack"].includes(editForm.type) && (
                                                                    <input placeholder="Passer" style={{ width: 70, fontSize: 11, padding: "2px 4px", border: "1px solid #d0d5dd", borderRadius: 4 }} value={editForm.passer} onChange={e => setEditForm(prev => ({ ...prev, passer: e.target.value }))} />
                                                                )}
                                                                {editForm.type === "completion" && (
                                                                    <input placeholder="Receiver" style={{ width: 70, fontSize: 11, padding: "2px 4px", border: "1px solid #d0d5dd", borderRadius: 4 }} value={editForm.receiver} onChange={e => setEditForm(prev => ({ ...prev, receiver: e.target.value }))} />
                                                                )}
                                                                {editForm.type === "run" && (
                                                                    <input placeholder="Rusher" style={{ width: 70, fontSize: 11, padding: "2px 4px", border: "1px solid #d0d5dd", borderRadius: 4 }} value={editForm.rusher} onChange={e => setEditForm(prev => ({ ...prev, rusher: e.target.value }))} />
                                                                )}
                                                                {["interception", "sack", "fumble"].includes(editForm.type) && (
                                                                    <input placeholder="Defender" style={{ width: 70, fontSize: 11, padding: "2px 4px", border: "1px solid #d0d5dd", borderRadius: 4 }} value={editForm.defender} onChange={e => setEditForm(prev => ({ ...prev, defender: e.target.value }))} />
                                                                )}
                                                                <input placeholder="Flag Pull" style={{ width: 70, fontSize: 11, padding: "2px 4px", border: "1px solid #d0d5dd", borderRadius: 4 }} value={editForm.flagPull} onChange={e => setEditForm(prev => ({ ...prev, flagPull: e.target.value }))} />
                                                            </div>
                                                        </td>
                                                        <td>
                                                            <select style={{ fontSize: 11, padding: "2px 4px", border: "1px solid #d0d5dd", borderRadius: 4 }} value={editForm.activeTeam} onChange={e => setEditForm(prev => ({ ...prev, activeTeam: e.target.value, teamName: e.target.value === "A" ? liveGame.teamA.name : liveGame.teamB.name }))}>
                                                                <option value="A">{liveGame.teamA.name}</option>
                                                                <option value="B">{liveGame.teamB.name}</option>
                                                            </select>
                                                        </td>
                                                        <td>
                                                            <select style={{ fontSize: 11, padding: "2px 4px", border: "1px solid #d0d5dd", borderRadius: 4 }} value={editForm.half} onChange={e => setEditForm(prev => ({ ...prev, half: e.target.value }))}>
                                                                <option value="1st">1st</option>
                                                                <option value="2nd">2nd</option>
                                                            </select>
                                                        </td>
                                                        <td>
                                                            <input type="number" style={{ width: 50, fontSize: 11, padding: "2px 4px", border: "1px solid #d0d5dd", borderRadius: 4, textAlign: "center" }} value={editForm.yards} min={0} onKeyDown={blockNonDigitKeys} onChange={e => setEditForm(prev => ({ ...prev, yards: toNonNegativeYards(e.target.value) }))} />
                                                        </td>
                                                        <td>
                                                            <select style={{ fontSize: 11, padding: "2px 4px", border: "1px solid #d0d5dd", borderRadius: 4 }} value={editForm.points} onChange={e => setEditForm(prev => ({ ...prev, points: e.target.value }))}>
                                                                <option value="">None</option>
                                                                <option value="None">None</option>
                                                                <option value="Touch Down">TD</option>
                                                                <option value="1 Pt.">1 Pt</option>
                                                                <option value="2 Pt.">2 Pt</option>
                                                            </select>
                                                        </td>
                                                        <td>
                                                            <div style={{ display: "flex", gap: 4, justifyContent: "center" }}>
                                                                <button className="admin-btn admin-btn-primary admin-btn-sm" onClick={handleSaveEdit} disabled={savingEdit} title="Save" style={{ padding: "2px 8px", fontSize: 11 }}>
                                                                    <i className="fa-solid fa-check"></i>
                                                                </button>
                                                                <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => setEditingPlayId(null)} title="Cancel" style={{ padding: "2px 8px", fontSize: 11 }}>
                                                                    <i className="fa-solid fa-times"></i>
                                                                </button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                ) : (
                                                    <tr key={play._id}>
                                                        <td style={{ color: "#6b7280" }}>{play.__originalIdx}</td>
                                                        <td>
                                                            <span style={{ display: "inline-block", padding: "2px 8px", borderRadius: 4, fontSize: 11, fontWeight: 600, background: play.type === "completion" ? "#dcfce7" : play.type === "interception" ? "#fef3c7" : play.type === "sack" ? "#fee2e2" : play.type === "fumble" ? "#fee2e2" : play.type === "run" ? "#dbeafe" : play.type === "timeout" ? "rgba(168,85,247,0.15)" : "#f3f4f6", color: play.type === "completion" ? "#166534" : play.type === "interception" ? "#92400e" : play.type === "sack" ? "#991b1b" : play.type === "fumble" ? "#991b1b" : play.type === "run" ? "#1e40af" : play.type === "timeout" ? "#a855f7" : "#374151" }}>
                                                                {playTypeLabel(play.type)}
                                                            </span>
                                                        </td>
                                                        <td style={{ fontSize: 12 }}>{playDescription(play)}</td>
                                                        <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>{flagPullLabel(play, roster) || "—"}</td>
                                                        <td>{play.teamName}</td>
                                                        <td>{play.half}</td>
                                                        <td style={{ textAlign: "center" }}>{play.yards || "—"}</td>
                                                        <td>{play.points && play.points !== "None" ? play.points : "—"}</td>
                                                        <td>
                                                            <div style={{ display: "flex", gap: 4, justifyContent: "center" }}>
                                                                <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => startEditPlay(play)} title="Edit" style={{ padding: "2px 8px", fontSize: 11 }}>
                                                                    <i className="fa-solid fa-pen"></i>
                                                                </button>
                                                                <button className="admin-btn admin-btn-danger admin-btn-sm" onClick={() => handleDeletePlay(play._id)} title="Delete" style={{ padding: "2px 8px", fontSize: 11 }}>
                                                                    <i className="fa-solid fa-trash"></i>
                                                                </button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                )
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {/* Footer — game actions are always available; Resume Game replaces End Game during a timeout */}
                <LiveGameFooter
                    status={liveGame.status}
                    isPaused={isPaused}
                    onClose={onClose}
                    onCancelGame={handleCancelGame}
                    onForfeit={() => setShowForfeitConfirm(true)}
                    onResetStats={() => setShowResetConfirm(true)}
                    onEndGame={handleCompleteGame}
                    onResume={handleResume}
                />
            </div>

            <ConfirmModal
                open={showForfeitConfirm}
                title="Forfeit Game?"
                message={`${forfeitingTeamName} will forfeit. Final score will be ${liveGame.teamA?.name} ${forfeitScoreA} - ${forfeitScoreB} ${liveGame.teamB?.name}.`}
                confirmLabel="Yes, Forfeit"
                onConfirm={handleForfeitConfirmed}
                onCancel={() => setShowForfeitConfirm(false)}
            />

            {showNoStatsPrompt && (
                <div className="admin-modal-backdrop" onClick={() => { if (!forfeiting) setShowNoStatsPrompt(false); }}>
                    <div className="admin-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
                        <button className="admin-modal-close" onClick={() => { if (!forfeiting) setShowNoStatsPrompt(false); }} aria-label="Close">
                            <i className="fa-solid fa-xmark"></i>
                        </button>
                        <h3 className="admin-modal-title">Schedule a No Stats Game?</h3>
                        <p style={{ fontSize: 14, color: "#5a5f72", margin: "0 0 20px" }}>
                            Choose <strong>Yes</strong> to bring in a stand-in team so the real opponent can still play out the game and rack up stats. Choose <strong>No</strong> to record the forfeit result immediately instead — no plays logged, the score updates right away and standings reflect the winner.
                        </p>
                        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                            <button type="button" className="admin-btn admin-btn-ghost" onClick={applyForfeitWithNoStatsGame} disabled={forfeiting}>
                                Yes
                            </button>
                            <button type="button" className="admin-btn admin-btn-danger" onClick={applyForfeitNoStats} disabled={forfeiting}>
                                {forfeiting ? "Recording..." : "No"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showSubstituteChoice && (
                <div className="admin-modal-backdrop" onClick={closeSubstituteFlow}>
                    <div className="admin-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
                        <button className="admin-modal-close" onClick={closeSubstituteFlow} aria-label="Close">
                            <i className="fa-solid fa-xmark"></i>
                        </button>
                        <h3 className="admin-modal-title">How should the No Stats Game be filled?</h3>
                        <p style={{ fontSize: 14, color: "#5a5f72", margin: "0 0 20px" }}>
                            {forfeitedSideTeam.name} didn&apos;t show up. Replace them with a real team so {activeTeam === "A" ? liveGame.teamB?.name : liveGame.teamA?.name} can still get game reps, or use a NO STATS placeholder.
                        </p>
                        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            <button type="button" className="admin-btn admin-btn-primary" onClick={openTeamPicker}>
                                <i className="fa-solid fa-people-group"></i> Select a Team
                            </button>
                            <button type="button" className="admin-btn admin-btn-ghost" onClick={applyNoStatsPlaceholder}>
                                NO STATS Placeholder
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showTeamPicker && (
                <div className="admin-modal-backdrop" onClick={() => { if (!applyingSubstitute) closeSubstituteFlow(); }}>
                    <div className="admin-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
                        <button className="admin-modal-close" onClick={() => { if (!applyingSubstitute) closeSubstituteFlow(); }} aria-label="Close">
                            <i className="fa-solid fa-xmark"></i>
                        </button>
                        <h3 className="admin-modal-title">Select a Team</h3>
                        <p style={{ fontSize: 14, color: "#5a5f72", margin: "0 0 16px" }}>
                            {forfeitedSideTeam.name} will be replaced by the team you pick below for this game only. {activeTeam === "A" ? liveGame.teamB?.name : liveGame.teamA?.name}&apos;s stats will count normally; the stand-in&apos;s plays are recorded but ignored.
                        </p>
                        {loadingLeagueTeams ? (
                            <div className="admin-loading"><div className="admin-spinner"></div>Loading teams...</div>
                        ) : (
                            <select
                                className="admin-form-select"
                                style={{ width: "100%", marginBottom: 20 }}
                                value={selectedSubTeamId}
                                onChange={(e) => setSelectedSubTeamId(e.target.value)}
                            >
                                <option value="">
                                    {availableSubTeams.length === 0 ? "No other teams in this league" : "Select a team..."}
                                </option>
                                {availableSubTeams.map((t) => (
                                    <option key={t._id} value={t._id}>{t.name}</option>
                                ))}
                            </select>
                        )}
                        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                            <button type="button" className="admin-btn admin-btn-ghost" onClick={closeSubstituteFlow} disabled={applyingSubstitute}>Cancel</button>
                            <button type="button" className="admin-btn admin-btn-primary" onClick={applySubstituteTeam} disabled={applyingSubstitute || !selectedSubTeamId}>
                                {applyingSubstitute ? "Starting..." : "Start No Stats Game"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <ConfirmModal
                open={showResetConfirm}
                title="Reset Game?"
                message="Are you sure you want to reset this game to its initial state? All scores and recorded plays will be cleared."
                confirmLabel="Yes, Reset"
                confirming={resetting}
                onConfirm={handleResetStats}
                onCancel={() => { if (!resetting) setShowResetConfirm(false); }}
            />
        </div>
    );
}

// Real (non-placeholder) teams of the game's league, for swapping a bracket
// slot ("D1 Championship", "TBD", …) for the team that actually plays.
function realLeagueTeams(teams, leagueId) {
    return teams.filter((t) => !t.isPlaceholder
        && (t.leagues || []).some((m) => String(m.league?._id || m.league || "") === leagueId));
}

// One placeholder side's "who's actually playing" dropdown.
function PlaceholderTeamSelect({ label, placeholderName, teams, value, excludeId, onChange, disabled }) {
    return (
        <div className="admin-form-group" style={{ marginBottom: 12 }}>
            <label className="admin-form-label">{label} — replaces &ldquo;{placeholderName}&rdquo;</label>
            <select className="admin-form-select" value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
                <option value="">Select team...</option>
                {teams.filter((t) => String(t._id) !== excludeId).map((t) => (
                    <option key={t._id} value={String(t._id)}>{t.name}</option>
                ))}
            </select>
        </div>
    );
}

// Gates the actual "Start Game" action behind a roster check — a game can't
// be started at all if either team has no players assigned, and the person
// starting it always gets one last confirmation prompt either way.
//
// A side that is still an org placeholder ("D1 Championship", "TBD", …) is a
// bracket slot, not a team: instead of counting its (empty) roster, the
// modal asks which real team is playing and starts the game with that team
// in the slot. The server checks the chosen team's roster and snapshots the
// placeholder so the fixture can be reset later.
function StartGameConfirmModal({ game, onClose, onConfirm }) {
    const [loading, setLoading] = useState(true);
    const [teamACount, setTeamACount] = useState(0);
    const [teamBCount, setTeamBCount] = useState(0);
    const [error, setError] = useState("");
    const [confirming, setConfirming] = useState(false);
    const [startError, setStartError] = useState("");
    const [pickA, setPickA] = useState("");
    const [pickB, setPickB] = useState("");

    const editA = Boolean(game.teamA?.isPlaceholder);
    const editB = Boolean(game.teamB?.isPlaceholder);
    const needsTeamPick = editA || editB;
    const leagueId = String(game.league?._id || game.league || "");
    const { teams, status: teamsStatus, retry: retryTeams } = useLeagueTeams(needsTeamPick ? leagueId : "");
    const realTeams = needsTeamPick ? realLeagueTeams(teams, leagueId) : [];
    const fixedAId = editA ? "" : String(game.teamA?.teamId || "");
    const fixedBId = editB ? "" : String(game.teamB?.teamId || "");

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch(`/api/games/${game._id}/roster`);
                const data = await res.json();
                if (cancelled) return;
                if (data.success) {
                    setTeamACount(data.data.teamA?.length || 0);
                    setTeamBCount(data.data.teamB?.length || 0);
                } else {
                    setError(data.error || "Failed to check team rosters");
                }
            } catch {
                if (!cancelled) setError("Failed to check team rosters");
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [game._id]);

    // Placeholder sides have no roster of their own — the chosen real team's
    // roster is checked by the server when the game starts.
    const missingTeams = [];
    if (!loading && !editA && teamACount < MIN_PLAYERS_TO_START) missingTeams.push({ name: game.teamA.name, count: teamACount });
    if (!loading && !editB && teamBCount < MIN_PLAYERS_TO_START) missingTeams.push({ name: game.teamB.name, count: teamBCount });
    const picksDone = (!editA || pickA) && (!editB || pickB);
    const canStart = !loading && !error && missingTeams.length === 0 && picksDone;

    const sideFor = (teamId, current) => {
        const team = realTeams.find((t) => String(t._id) === teamId);
        return team ? { teamId: team._id, name: team.name, logo: team.logo || "", score: current?.score ?? 0 } : null;
    };

    const handleConfirm = async () => {
        setStartError("");
        const sides = {};
        if (editA) sides.teamA = sideFor(pickA, game.teamA);
        if (editB) sides.teamB = sideFor(pickB, game.teamB);
        if (Object.values(sides).some((s) => !s)) {
            setStartError("Select the team for each placeholder first.");
            return;
        }
        setConfirming(true);
        try {
            const err = await onConfirm(sides);
            if (err) setStartError(err);
        } finally {
            setConfirming(false);
        }
    };

    return (
        <div className="admin-modal-backdrop" onClick={onClose}>
            <div className="admin-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
                <button className="admin-modal-close" onClick={onClose} aria-label="Close">
                    <i className="fa-solid fa-xmark"></i>
                </button>
                <h3 className="admin-modal-title">Start Game?</h3>
                <p style={{ fontSize: 14, color: "#5a5f72", margin: "0 0 16px" }}>
                    {game.teamA.name} vs {game.teamB.name}
                </p>

                {loading ? (
                    <div className="admin-loading"><div className="admin-spinner"></div>Checking team rosters...</div>
                ) : error ? (
                    <div style={{ background: "rgba(220,38,38,0.08)", border: "1px solid rgba(220,38,38,0.3)", borderRadius: 8, padding: 12, fontSize: 13, color: "#dc2626" }}>
                        <i className="fa-solid fa-triangle-exclamation" style={{ marginRight: 6 }}></i>{error}
                    </div>
                ) : missingTeams.length > 0 ? (
                    <div style={{ background: "rgba(220,38,38,0.08)", border: "1px solid rgba(220,38,38,0.3)", borderRadius: 8, padding: 12, fontSize: 13, color: "#dc2626" }}>
                        <i className="fa-solid fa-triangle-exclamation" style={{ marginRight: 6 }}></i>
                        {missingTeams.map((t, i) => (
                            <span key={t.name}>
                                {i > 0 && " and "}
                                <strong>{t.name}</strong> has only {t.count} player{t.count === 1 ? "" : "s"}
                            </span>
                        ))}
                        . Each team needs at least {MIN_PLAYERS_TO_START} players before starting.
                    </div>
                ) : needsTeamPick ? (
                    <div style={{ fontSize: 13, color: "#5a5f72" }}>
                        <i className="fa-solid fa-circle-info" style={{ color: "#d97706", marginRight: 6 }}></i>
                        {editA && editB
                            ? "Both sides are placeholders. Pick the teams that are playing."
                            : `${editA ? game.teamA.name : game.teamB.name} is a placeholder. Pick the team that is playing.`}
                    </div>
                ) : (
                    <div style={{ fontSize: 13, color: "#5a5f72" }}>
                        <i className="fa-solid fa-circle-check" style={{ color: "#16a34a", marginRight: 6 }}></i>
                        Both teams have at least {MIN_PLAYERS_TO_START} players assigned.
                    </div>
                )}

                {needsTeamPick && !loading && !error && missingTeams.length === 0 && (
                    <div style={{ marginTop: 14 }}>
                        <LeagueTeamsNotice status={teamsStatus} onRetry={retryTeams} />
                        {teamsStatus === "loaded" && realTeams.length === 0 && (
                            <p style={{ fontSize: 13, color: "#dc2626", margin: "0 0 8px" }}>This league has no teams to pick from.</p>
                        )}
                        {editA && (
                            <PlaceholderTeamSelect label="Team A" placeholderName={game.teamA.name} teams={realTeams}
                                value={pickA} excludeId={pickB || fixedBId} onChange={setPickA}
                                disabled={teamsStatus !== "loaded" || confirming} />
                        )}
                        {editB && (
                            <PlaceholderTeamSelect label="Team B" placeholderName={game.teamB.name} teams={realTeams}
                                value={pickB} excludeId={pickA || fixedAId} onChange={setPickB}
                                disabled={teamsStatus !== "loaded" || confirming} />
                        )}
                    </div>
                )}

                {startError && (
                    <div role="alert" style={{ marginTop: 12, background: "rgba(220,38,38,0.08)", border: "1px solid rgba(220,38,38,0.3)", borderRadius: 8, padding: 12, fontSize: 13, color: "#dc2626" }}>
                        <i className="fa-solid fa-triangle-exclamation" style={{ marginRight: 6 }}></i>{startError}
                    </div>
                )}

                <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 20 }}>
                    <button className="admin-btn admin-btn-ghost" onClick={onClose} disabled={confirming}>Cancel</button>
                    <button
                        className="admin-btn admin-btn-danger"
                        onClick={handleConfirm}
                        disabled={!canStart || confirming}
                        title={!canStart && !loading && !error ? (picksDone ? `Both teams need at least ${MIN_PLAYERS_TO_START} players assigned` : "Pick the team for each placeholder") : undefined}
                    >
                        {confirming ? "Starting..." : "Yes, Start Game"}
                    </button>
                </div>
            </div>
        </div>
    );
}

const GAME_CSV_HEADERS = ["season", "league", "date", "time", "teamA", "teamB", "venue", "field"];
const GAME_CSV_SAMPLE = [
    ["Spring 2025", "Men's Flag Football", "15/04/2025", "18:00", "Red Dragons", "Blue Hawks", "Central Park", ""],
    ["Spring 2025", "Men's Flag Football", "16/04/2025", "19:30", "Gold Tigers", "Silver Wolves", "Riverside Field", "1"],
    ["Spring 2025", "Women's League", "17/04/2025", "17:00", "Phoenix", "Storm", "West Side Park", "2"],
];

function GameCsvImportModal({ onClose, onImportDone }) {
    const { showSuccess, showError } = useToast();
    const fileInputRef = useRef(null);
    const [file, setFile] = useState(null);
    const [preview, setPreview] = useState(null);
    const [importing, setImporting] = useState(false);
    const [results, setResults] = useState(null);
    const [dragOver, setDragOver] = useState(false);

    const downloadTemplate = () => {
        const rows = [
            GAME_CSV_HEADERS.join(","),
            ...GAME_CSV_SAMPLE.map((r) =>
                r.map((v) => (v.includes(",") ? `"${v}"` : v)).join(",")
            ),
        ];
        const blob = new Blob([rows.join("\n")], { type: "text/csv" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "games_import_template.csv";
        a.click();
        URL.revokeObjectURL(url);
    };

    const parseCsvText = (text) => {
        const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter((l) => l.trim());
        if (lines.length < 2) return null;
        const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
        const rows = lines.slice(1).map((line) => {
            const vals = [];
            let current = "";
            let inQuotes = false;
            for (let i = 0; i < line.length; i++) {
                if (line[i] === '"') { inQuotes = !inQuotes; }
                else if (line[i] === "," && !inQuotes) { vals.push(current.trim()); current = ""; }
                else { current += line[i]; }
            }
            vals.push(current.trim());
            return vals;
        });
        return { headers, rows };
    };

    const handleFile = (f) => {
        if (!f || !f.name.endsWith(".csv")) {
            showError("Please select a .csv file");
            return;
        }
        setFile(f);
        setResults(null);
        const reader = new FileReader();
        reader.onload = (e) => {
            const parsed = parseCsvText(e.target.result);
            setPreview(parsed);
        };
        reader.readAsText(f);
    };

    const handleImport = async () => {
        if (!file) return;
        setImporting(true);
        try {
            const fd = new FormData();
            fd.append("file", file);
            const res = await fetch("/api/admin/import/games", { method: "POST", body: fd });
            const data = await res.json();
            if (!data.success) {
                showError(data.error || "Import failed");
                setImporting(false);
                return;
            }
            setResults(data.data);
            if (data.data.created > 0) {
                showSuccess(`${data.data.created} game(s) imported successfully!`);
                onImportDone();
            }
        } catch {
            showError("Import failed");
        } finally {
            setImporting(false);
        }
    };

    const statusColor = (s) => s === "created" ? "#16a34a" : s === "skipped" ? "#f59e0b" : "#dc2626";
    const statusIcon = (s) => s === "created" ? "fa-check-circle" : s === "skipped" ? "fa-forward" : "fa-times-circle";

    return (
        <div className="admin-modal-backdrop">
            <div className="admin-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 720, maxHeight: "90vh", overflowY: "auto" }}>
                <button className="admin-modal-close" onClick={onClose} aria-label="Close">
                    <i className="fa-solid fa-xmark"></i>
                </button>
                <h3 className="admin-modal-title">
                    <i className="fa-solid fa-file-csv" style={{ color: "#FF1E00", marginRight: 8 }}></i>
                    Import Games from CSV
                </h3>

                {/* Step 1: Download template */}
                <div style={{ background: "#f9fafb", border: "1px solid #e8eaef", borderRadius: 8, padding: 14, marginBottom: 16 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                        <div>
                            <div style={{ fontWeight: 600, fontSize: 13, color: "#1a1d26", marginBottom: 2 }}>Step 1: Download Template</div>
                            <div style={{ fontSize: 12, color: "#8b90a0" }}>Get a sample CSV with the correct column headers</div>
                        </div>
                        <button className="admin-btn admin-btn-ghost" onClick={downloadTemplate} style={{ whiteSpace: "nowrap" }}>
                            <i className="fa-solid fa-download"></i> Download Template
                        </button>
                    </div>
                    <div style={{ marginTop: 10, fontSize: 11, color: "#8b90a0" }}>
                        <strong>Required:</strong> season, league, date (DD/MM/YYYY), teamA, teamB, venue &nbsp;|&nbsp; <strong>Optional:</strong> time
                    </div>
                </div>

                {/* Step 2: Upload */}
                <div style={{ marginBottom: 16 }}>
                    <div style={{ fontWeight: 600, fontSize: 13, color: "#1a1d26", marginBottom: 8 }}>Step 2: Upload your CSV</div>
                    <div
                        onClick={() => fileInputRef.current?.click()}
                        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                        onDragLeave={() => setDragOver(false)}
                        onDrop={(e) => { e.preventDefault(); setDragOver(false); handleFile(e.dataTransfer.files[0]); }}
                        style={{
                            border: `2px dashed ${dragOver ? "#FF1E00" : "#d5d8e0"}`,
                            borderRadius: 8,
                            padding: "28px 20px",
                            textAlign: "center",
                            cursor: "pointer",
                            background: dragOver ? "rgba(255,30,0,0.03)" : "#fff",
                            transition: "all 0.2s ease",
                        }}
                    >
                        <i className="fa-solid fa-cloud-arrow-up" style={{ fontSize: 28, color: dragOver ? "#FF1E00" : "#a0a4b2", marginBottom: 8, display: "block" }}></i>
                        <div style={{ fontSize: 13, color: "#5a5f72", fontWeight: 500 }}>
                            {file ? (<><i className="fa-solid fa-file-csv" style={{ color: "#16a34a", marginRight: 6 }}></i>{file.name}</>) : "Drag & drop a CSV file here, or click to browse"}
                        </div>
                        {file && <div style={{ fontSize: 11, color: "#8b90a0", marginTop: 4 }}>Click to change file</div>}
                    </div>
                    <input ref={fileInputRef} type="file" accept=".csv" style={{ display: "none" }} onChange={(e) => handleFile(e.target.files[0])} />
                </div>

                {/* Preview */}
                {preview && !results && (
                    <div style={{ marginBottom: 16 }}>
                        <div style={{ fontWeight: 600, fontSize: 13, color: "#1a1d26", marginBottom: 8 }}>Preview ({preview.rows.length} rows found)</div>
                        <div style={{ overflowX: "auto", border: "1px solid #e8eaef", borderRadius: 6 }}>
                            <table className="admin-table" style={{ fontSize: 12 }}>
                                <thead>
                                    <tr>{preview.headers.map((h) => <th key={h}>{h}</th>)}</tr>
                                </thead>
                                <tbody>
                                    {preview.rows.slice(0, 5).map((row, i) => (
                                        <tr key={i}>{row.map((v, j) => <td key={j}>{v || <span style={{ color: "#ccc" }}>—</span>}</td>)}</tr>
                                    ))}
                                    {preview.rows.length > 5 && (
                                        <tr><td colSpan={preview.headers.length} style={{ textAlign: "center", color: "#8b90a0", fontStyle: "italic" }}>... and {preview.rows.length - 5} more rows</td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* Results */}
                {results && (
                    <div style={{ marginBottom: 16 }}>
                        <div style={{ fontWeight: 600, fontSize: 13, color: "#1a1d26", marginBottom: 10 }}>Import Results</div>
                        <div style={{ display: "flex", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
                            <div style={{ flex: 1, minWidth: 100, background: "rgba(34,197,94,0.08)", border: "1px solid rgba(34,197,94,0.2)", borderRadius: 6, padding: "10px 14px", textAlign: "center" }}>
                                <div style={{ fontSize: 22, fontWeight: 700, color: "#16a34a" }}>{results.created}</div>
                                <div style={{ fontSize: 11, color: "#16a34a" }}>Created</div>
                            </div>
                            <div style={{ flex: 1, minWidth: 100, background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.2)", borderRadius: 6, padding: "10px 14px", textAlign: "center" }}>
                                <div style={{ fontSize: 22, fontWeight: 700, color: "#f59e0b" }}>{results.skipped}</div>
                                <div style={{ fontSize: 11, color: "#f59e0b" }}>Skipped</div>
                            </div>
                            <div style={{ flex: 1, minWidth: 100, background: "rgba(220,38,38,0.08)", border: "1px solid rgba(220,38,38,0.2)", borderRadius: 6, padding: "10px 14px", textAlign: "center" }}>
                                <div style={{ fontSize: 22, fontWeight: 700, color: "#dc2626" }}>{results.errors}</div>
                                <div style={{ fontSize: 11, color: "#dc2626" }}>Errors</div>
                            </div>
                        </div>
                        {results.details.filter((d) => d.status !== "created").length > 0 && (
                            <div style={{ overflowX: "auto", border: "1px solid #e8eaef", borderRadius: 6 }}>
                                <table className="admin-table" style={{ fontSize: 12 }}>
                                    <thead>
                                        <tr><th>Row</th><th>Game</th><th>Status</th><th>Reason</th></tr>
                                    </thead>
                                    <tbody>
                                        {results.details.filter((d) => d.status !== "created").map((d, i) => (
                                            <tr key={i}>
                                                <td>{d.row}</td>
                                                <td style={{ fontWeight: 500 }}>{d.name}</td>
                                                <td><span style={{ color: statusColor(d.status), fontWeight: 600, fontSize: 11 }}><i className={`fa-solid ${statusIcon(d.status)}`} style={{ marginRight: 4 }}></i>{d.status}</span></td>
                                                <td style={{ color: "#5a5f72" }}>{d.reason}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                )}

                <div style={{ display: "flex", gap: 10, marginTop: 20, justifyContent: "flex-end" }}>
                    <button className="admin-btn admin-btn-ghost" onClick={onClose}>{results ? "Close" : "Cancel"}</button>
                    {!results && (
                        <button className="admin-btn admin-btn-primary" onClick={handleImport} disabled={!file || importing}>
                            {importing ? (<><i className="fa-solid fa-spinner fa-spin" style={{ marginRight: 6 }}></i>Importing...</>) : (<><i className="fa-solid fa-file-import" style={{ marginRight: 6 }}></i>Import Games</>)}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}

export default function AdminGamesPage() {
    const { user, activeRole } = useAuth();
    const [orgs, setOrgs] = useState([]);
    const [selectedOrg, setSelectedOrg] = useState("");
    const [scheduleDays, setScheduleDays] = useState([]);
    const [seasons, setSeasons] = useState([]);
    const [leagues, setLeagues] = useState([]);
    const [scheduledLeagueIds, setScheduledLeagueIds] = useState(null);
    const [games, setGames] = useState([]);
    const [venues, setVenues] = useState([]);
    const [loading, setLoading] = useState(false);
    const [gamesLoading, setGamesLoading] = useState(false);
    const [gamePage, setGamePage] = useState(1);
    const [showModal, setShowModal] = useState(false);
    const [editTarget, setEditTarget] = useState(null);
    const [showLiveStats, setShowLiveStats] = useState(false);
    const [liveStatsTarget, setLiveStatsTarget] = useState(null);
    const [startConfirmTarget, setStartConfirmTarget] = useState(null);
    const [importModalOpen, setImportModalOpen] = useState(false);
    const [filterSeason, setFilterSeason] = useState("");
    const [filterLeague, setFilterLeague] = useState("");
    const [filterLocationName, setFilterLocationName] = useState("");
    // Geo filter state
    const [filterState, setFilterState] = useState("");
    const [filterCounty, setFilterCounty] = useState("");
    const [filterCity, setFilterCity] = useState("");
    const [filterVenue, setFilterVenue] = useState("");
    const [searchQuery, setSearchQuery] = useState("");
    const { showSuccess, showError } = useToast();

    const effectiveRole = activeRole || user?.role;
    const organizerOrg = user?.roleOrganizations?.[effectiveRole] || user?.organization;
    const isOrganizer = effectiveRole === "organizer" && organizerOrg?.slug;

    const fetchOrgs = useCallback(async () => {
        if (isOrganizer) {
            setSelectedOrg(organizerOrg.slug);
            return;
        }
        try {
            const res = await fetch("/api/organizations");
            const data = await res.json();
            if (data.success) setOrgs(data.data);
        } catch { showError("Failed to load organizations"); }
    }, [isOrganizer, organizerOrg?.slug]);

    useEffect(() => { fetchOrgs(); }, [fetchOrgs]);

    // Only the selected season's games: the list never shows any other
    // season, and the org's whole history (~20k games / ~20MB for XFlag after
    // the legacy import) took minutes to download. A response for a season
    // that's no longer selected is ignored.
    const latestGamesRequest = useRef(0);
    const fetchAllGames = useCallback(async () => {
        const requestId = ++latestGamesRequest.current;
        if (!selectedOrg || !filterSeason) { setGames([]); setGamesLoading(false); return; }
        setGamesLoading(true);
        try {
            const res = await fetch(`/api/organizations/${selectedOrg}/games?season=${encodeURIComponent(filterSeason)}`);
            const data = await res.json();
            if (requestId !== latestGamesRequest.current) return;
            if (data.success) { setGames(data.data); setGamePage(1); }
            else { setGames([]); showError(data.error || "Failed to load games"); }
        } catch {
            if (requestId === latestGamesRequest.current) showError("Failed to load games");
        } finally {
            if (requestId === latestGamesRequest.current) setGamesLoading(false);
        }
    }, [selectedOrg, filterSeason, showError]);

    useEffect(() => { fetchAllGames(); }, [fetchAllGames]);

    // Fetch seasons + venues when org changes; games follow the selected
    // season (fetchAllGames above). Teams aren't loaded here — the game modal
    // fetches just the selected league's (useLeagueTeams).
    useEffect(() => {
        if (!selectedOrg) { setSeasons([]); setLeagues([]); setGames([]); setVenues([]); setScheduleDays([]); setScheduledLeagueIds(null); return; }
        setLoading(true);
        (async () => {
            try {
                const [seasonRes, leagueRes, venueRes, orgRes, scheduleRes] = await Promise.all([
                    fetch(`/api/organizations/${selectedOrg}/seasons`),
                    fetch(`/api/organizations/${selectedOrg}/leagues`),
                    fetch("/api/locations"),
                    fetch(`/api/organizations/${selectedOrg}`),
                    fetch(`/api/schedules?organization=${selectedOrg}&fields=summary`),
                ]);
                const [seasonData, leagueData, venueData, orgData, scheduleData] = await Promise.all([
                    seasonRes.json(), leagueRes.json(), venueRes.json(), orgRes.json(), scheduleRes.json(),
                ]);
                if (seasonData.success) setSeasons(seasonData.data);
                if (orgData.success) setScheduleDays(orgData.data?.scheduleDays || []);
                if (leagueData.success) setLeagues(leagueData.data);
                // Only leagues with at least one Active schedule show up in the
                // filter dropdown. null (fetch failed / no schedule permission)
                // means "unknown" — leaves the dropdown unfiltered rather than
                // hiding every league.
                if (scheduleData.success) {
                    const ids = new Set(
                        scheduleData.data
                            .filter(s => s.status === "Active" && s.leagueId?._id)
                            .map(s => String(s.leagueId._id))
                    );
                    setScheduledLeagueIds(ids);
                } else {
                    setScheduledLeagueIds(null);
                }
                if (venueData.success) {
                    // /api/locations returns every venue system-wide — scope the
                    // geo filters down to just the counties this org operates in
                    // (Organization.locations), not every state in the system.
                    const orgLocationKeys = orgData.success
                        ? new Set((orgData.data?.locations || []).map((l) => `${l.countyName}|${l.stateAbbr}`))
                        : null;
                    const scopedVenues = orgLocationKeys
                        ? venueData.data.filter((v) => orgLocationKeys.has(`${v.countyName}|${v.stateAbbr}`))
                        : venueData.data;
                    setVenues(scopedVenues);
                }
            } catch { showError("Failed to load data"); }
            finally { setLoading(false); }
        })();
    }, [selectedOrg]);

    // Default the Season filter to this org's current default season, as
    // soon as seasons load — kept as its own effect (not inlined in the
    // fetch above) so a failure in any of the OTHER parallel fetches above
    // (teams/venues/games) can never prevent this from applying. Re-armed
    // whenever the org changes, so switching orgs re-defaults to THAT org's
    // own current season instead of keeping whichever was picked before.
    const [seasonDefaultApplied, setSeasonDefaultApplied] = useState(false);
    useEffect(() => { setSeasonDefaultApplied(false); }, [selectedOrg]);
    useEffect(() => {
        if (seasonDefaultApplied || seasons.length === 0) return;
        const defaultSeason = seasons.find(s => s.isDefault) || seasons[0];
        if (defaultSeason) setFilterSeason(defaultSeason._id);
        setSeasonDefaultApplied(true);
    }, [seasons, seasonDefaultApplied]);

    // Computed and cascaded filter logic
    const availableLeagues = (filterSeason
        ? leagues.filter(l => (l.season?._id || l.season) === filterSeason)
        : leagues
    ).filter(l => !scheduledLeagueIds || scheduledLeagueIds.has(String(l._id)));

    useEffect(() => {
        setFilterLeague("");
    }, [filterSeason]);

    // Reset geo filters when league changes
    useEffect(() => {
        setFilterState(""); setFilterCounty(""); setFilterCity(""); setFilterVenue("");
    }, [filterLeague]);

    useEffect(() => {
        if (!filterLeague) {
            setFilterLocationName("");
            return;
        }
        const league = leagues.find(l => l._id === filterLeague);
        if (league && league.location) {
            setFilterLocationName(league.location);
        } else {
            setFilterLocationName("");
        }
    }, [filterLeague, leagues]);

    // Geo filter derived options (from venues already fetched for the org)
    const geoStateOptions = [...new Map(venues.filter(v => v.stateId).map(v => [String(v.stateId), { id: String(v.stateId), name: v.stateName }])).values()].sort((a, b) => a.name.localeCompare(b.name));
    const geoCountyOptions = filterState ? [...new Map(venues.filter(v => String(v.stateId) === filterState).map(v => [String(v.countyId), { id: String(v.countyId), name: v.countyName }])).values()].sort((a, b) => a.name.localeCompare(b.name)) : [];
    const geoCityOptions = filterState ? [...new Set(venues.filter(v => (filterCounty ? String(v.countyId) === filterCounty : String(v.stateId) === filterState) && v.cityName).map(v => v.cityName))].sort() : [];
    const geoVenueOptions = filterCity
        ? venues.filter(v => v.cityName === filterCity && (filterCounty ? String(v.countyId) === filterCounty : String(v.stateId) === filterState)).sort((a, b) => a.name.localeCompare(b.name))
        : filterCounty ? venues.filter(v => String(v.countyId) === filterCounty).sort((a, b) => a.name.localeCompare(b.name))
        : filterState ? venues.filter(v => String(v.stateId) === filterState).sort((a, b) => a.name.localeCompare(b.name))
        : [];
    const handleGeoStateChange = (val) => { setFilterState(val); setFilterCounty(""); setFilterCity(""); setFilterVenue(""); };
    const handleGeoCountyChange = (val) => { setFilterCounty(val); setFilterCity(""); setFilterVenue(""); };

    const filteredGames = (() => {
        if (!filterSeason) return [];
        // No specific league picked — show every league in the selected
        // season (availableLeagues is already scoped to it) instead of
        // requiring one, matching how the Season filter alone works
        // elsewhere (Leagues/Teams/Schedules pages).
        let byLeague = filterLeague
            ? games.filter(g => String(g.league) === filterLeague)
            : (() => {
                const seasonLeagueIds = new Set(availableLeagues.map(l => String(l._id)));
                return games.filter(g => seasonLeagueIds.has(String(g.league)));
            })();
        if (filterState || filterCounty || filterCity || filterVenue) {
            byLeague = byLeague.filter(g => {
                const locStr = g.location || "";
                const dashIdx = locStr.indexOf(" - ");
                const venueName = dashIdx > -1 ? locStr.substring(0, dashIdx) : locStr;
                const v = venues.find(ven => ven.name === venueName);
                if (!v) return false;
                if (filterVenue) return venueName === filterVenue;
                if (filterCity) return (v.cityName || "") === filterCity;
                if (filterCounty) return String(v.countyId) === filterCounty;
                if (filterState) return String(v.stateId) === filterState;
                return true;
            });
        }
        const q = searchQuery.trim().toLowerCase();
        if (!q) return byLeague;
        const looksLikeDate = q.includes("/");
        const looksLikeTime = q.includes(":");
        return byLeague.filter(g => {
            const fields = [
                g.teamA?.name || "",
                g.teamB?.name || "",
                g.location || "",
                g.teamA?.score != null ? String(g.teamA.score) : "",
                g.teamB?.score != null ? String(g.teamB.score) : "",
            ];
            if (looksLikeDate) {
                const dateObj = new Date(g.date.split("T")[0] + "T12:00:00Z");
                fields.push(dateObj.toLocaleDateString(), g.date.split("T")[0]);
            }
            if (looksLikeTime) fields.push(g.time || "");
            const haystack = fields.join(" ").toLowerCase();
            return haystack.includes(q);
        });
    })().sort((a, b) => new Date(b.date) - new Date(a.date) || (b.time || "").localeCompare(a.time || ""));


    const handleSave = async (payload) => {
        const { leagueId, ...gameData } = payload;
        try {
            if (editTarget) {
                // Include league if it changed
                if (leagueId && leagueId !== editTarget.league) {
                    gameData.league = leagueId;
                }
                const res = await fetch(`/api/games/${editTarget._id}`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(gameData),
                });
                const data = await res.json();
                if (!data.success) { showError(data.error); return; }
                showSuccess("Game updated!");
            } else {
                const res = await fetch(`/api/seasons/${leagueId}/games`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(gameData),
                });
                const data = await res.json();
                if (!data.success) { showError(data.error); return; }
                showSuccess("Game scheduled!");
            }
            setShowModal(false);
            setEditTarget(null);
            // Refresh all games
            await fetchAllGames();
        } catch { showError("Failed to save game"); }
    };

    const requestDeleteGame = (gameId, confirmHistory) =>
        fetch(`/api/games/${gameId}${confirmHistory ? "?confirmDeleteHistory=true" : ""}`, { method: "DELETE" });

    const deleteGame = async (gameId) => {
        if (!confirm("Delete this game?")) return;
        try {
            let res = await requestDeleteGame(gameId, false);
            let data = await res.json();

            // The server refuses to erase a played game / recorded stats until
            // the user has seen exactly what will be lost.
            if (res.status === 409 && data.code === "HAS_GAME_HISTORY") {
                const sure = confirm(
                    `${data.error}

This cannot be undone: the score, stats and standings from this game will be lost.

Delete anyway?`
                );
                if (!sure) return;
                res = await requestDeleteGame(gameId, true);
                data = await res.json();
            }

            if (!data.success) { showError(data.error); return; }
            setGames(prev => prev.filter(g => g._id !== gameId));
            showSuccess("Game deleted!");
        } catch { showError("Failed to delete game"); }
    };

    // Games that haven't started yet get gated behind the roster-check
    // confirmation; a game already in progress or completed just opens
    // straight into Live Stats since there's no "start" decision left to make.
    const openLiveStats = (game) => {
        if (game.status === "upcoming") {
            setStartConfirmTarget(game);
        } else {
            setLiveStatsTarget(game);
            setShowLiveStats(true);
        }
    };

    // `sides` holds the real team picked for each placeholder side
    // ({ teamA?, teamB? }). Returns an error message for the modal to show,
    // or null once the game has started.
    const confirmStartGame = async (sides = {}) => {
        const target = startConfirmTarget;
        try {
            const res = await fetch(`/api/games/${target._id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: "in_progress", ...sides }),
            });
            const data = await res.json();
            if (!data.success) return data.error || "Failed to start game";
            // Open Live Stats already showing in_progress so its own "Start
            // Game" button — gated on status === "upcoming" — doesn't render
            // a second time.
            const swapped = (key) => (sides[key] ? { ...target[key], ...sides[key], isPlaceholder: false } : target[key]);
            setLiveStatsTarget({ ...target, teamA: swapped("teamA"), teamB: swapped("teamB"), status: "in_progress" });
            setShowLiveStats(true);
            setStartConfirmTarget(null);
            fetchAllGames();
            return null;
        } catch {
            return "Failed to start game";
        }
    };

    const canView   = user && hasAnyAccess(user, ["manage_games", "game_view", "game_create", "game_update", "game_delete"]);
    const canCreate = user && hasAnyAccess(user, ["manage_games", "game_create"]);
    const canUpdate = user && hasAnyAccess(user, ["manage_games", "game_update"]);
    const canDelete = user && hasAnyAccess(user, ["manage_games", "game_delete"]);

    return (
        <AdminLayout title="Games">
            {!canView ? (
                <div className="admin-empty">
                    <i className="fa-solid fa-lock"></i>
                    <p>You don&apos;t have permission to manage games.</p>
                </div>
            ) : (
                <>
                    {/* Organization selector for super admins */}
                    {!isOrganizer && (
                        <div className="admin-card">
                            <div className="admin-card-body" style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                                <div style={{ flex: 1, minWidth: 200 }}>
                                    <label className="admin-form-label">Organization</label>
                                    <select className="admin-form-select" value={selectedOrg} onChange={e => setSelectedOrg(e.target.value)}>
                                        <option value="">Select organization...</option>
                                        {orgs.map(o => <option key={o.slug} value={o.slug}>{o.name}</option>)}
                                    </select>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Game Filters */}
                    <div className="admin-card" style={{ marginBottom: 20 }}>
                        <div className="admin-card-header" style={{ paddingBottom: 16 }}>
                            <h3 style={{ margin: 0 }}>Select League to View Games</h3>
                        </div>
                        <div className="admin-card-body" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16 }}>
                            <div className="admin-form-group" style={{ marginBottom: 0 }}>
                                <label className="admin-form-label">Season *</label>
                                <select className="admin-form-select" value={filterSeason} onChange={e => setFilterSeason(e.target.value)}>
                                    <option value="">Select Season...</option>
                                    {seasons.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
                                </select>
                            </div>
                            <div className="admin-form-group" style={{ marginBottom: 0 }}>
                                <label className="admin-form-label">League</label>
                                <select className="admin-form-select" value={filterLeague} onChange={e => setFilterLeague(e.target.value)} disabled={!filterSeason}>
                                    <option value="">All Leagues</option>
                                    {availableLeagues.map(l => <option key={l._id} value={l._id}>{l.name}</option>)}
                                </select>
                            </div>
                            <div className="admin-form-group" style={{ marginBottom: 0 }}>
                                <label className="admin-form-label">Location</label>
                                <input className="admin-form-input" value={filterLocationName} readOnly disabled style={{ background: "#f3f4f6", cursor: "not-allowed", color: "#6b7280" }} placeholder="Auto-populated by league" />
                            </div>
                        </div>
                    </div>

                    {/* Games List */}
                    {!filterSeason ? (
                        <div className="admin-card">
                            <div className="admin-empty" style={{ padding: "60px 20px" }}>
                                <i className="fa-solid fa-filter" style={{ fontSize: 40, color: "#cbd5e1", marginBottom: 16, display: "block" }}></i>
                                <h3 style={{ fontSize: 18, color: "#1e293b", fontWeight: 600 }}>Please select a Season</h3>
                                <p style={{ color: "#6b7280" }}>Select the options above to view the scheduled games.</p>
                            </div>
                        </div>
                    ) : (
                        <div className="admin-card">
                            <div className="admin-card-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                                <h3>Games ({filteredGames.length})</h3>
                                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                                <div style={{ position: "relative" }}>
                                    <i className="fa-solid fa-magnifying-glass" style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", fontSize: 12, color: "#9ca3af", pointerEvents: "none" }}></i>
                                    <input
                                        type="text"
                                        className="admin-form-input"
                                        placeholder="Search date, team, score..."
                                        value={searchQuery}
                                        onChange={(e) => { setSearchQuery(e.target.value); setGamePage(1); }}
                                        style={{ width: 200, height: 34, fontSize: 13, paddingLeft: 28 }}
                                    />
                                </div>
                            {geoStateOptions.length > 0 && (
                                <>
                                    <select className="admin-form-select" value={filterState} onChange={(e) => handleGeoStateChange(e.target.value)} style={{ width: 155, height: 34, fontSize: 13 }}>
                                        <option value="">All States</option>
                                        {geoStateOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                                    </select>
                                    {filterState && (
                                        <select className="admin-form-select" value={filterCounty} onChange={(e) => handleGeoCountyChange(e.target.value)} style={{ width: 155, height: 34, fontSize: 13 }}>
                                            <option value="">All Counties</option>
                                            {geoCountyOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                                        </select>
                                    )}
                                    {filterState && (
                                        <select className="admin-form-select" value={filterCity} onChange={(e) => { setFilterCity(e.target.value); setFilterVenue(""); }} style={{ width: 155, height: 34, fontSize: 13 }}>
                                            <option value="">All Cities</option>
                                            {geoCityOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                                        </select>
                                    )}
                                    {filterState && (
                                        <select className="admin-form-select" value={filterVenue} onChange={(e) => setFilterVenue(e.target.value)} style={{ width: 175, height: 34, fontSize: 13 }}>
                                            <option value="">All Locations</option>
                                            {geoVenueOptions.map((v) => <option key={v._id} value={v.name}>{v.name}</option>)}
                                        </select>
                                    )}
                                    {(filterState || filterCounty || filterCity || filterVenue) && (
                                        <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => { setFilterState(""); setFilterCounty(""); setFilterCity(""); setFilterVenue(""); }} style={{ height: 34, whiteSpace: "nowrap" }}>
                                            <i className="fa-solid fa-xmark"></i> Clear
                                        </button>
                                    )}
                                </>
                            )}
                            </div>
                        </div>

                        {loading || gamesLoading ? (
                            <div className="admin-loading">
                                <div className="admin-spinner"></div>
                                Loading games...
                            </div>
                        ) : filteredGames.length === 0 ? (
                            <div className="admin-empty">
                                <i className="fa-solid fa-football"></i>
                                <p>No games scheduled yet in this league. Add one to get started.</p>
                            </div>
                        ) : (
                            <>
                            <div className="games-table-wrap" style={{ overflowX: "auto" }}>
                                <table className="admin-table">
                                    <thead>
                                        <tr>
                                            <th>Date</th>
                                            <th>Time</th>
                                            <th>Team A</th>
                                            <th>Team B</th>
                                            <th>Venue</th>
                                            <th>Status</th>
                                            <th>Score</th>
                                            <th style={{ width: 140 }}>Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredGames.slice((gamePage - 1) * GAMES_PER_PAGE, gamePage * GAMES_PER_PAGE).map(game => (
                                            <tr key={game._id}>
                                                <td>{new Date(game.date.split("T")[0] + "T12:00:00Z").toLocaleDateString()}</td>
                                                <td>{game.time || "—"}</td>
                                                <td style={{ fontWeight: 600 }}>{game.teamA.name}</td>
                                                <td style={{ fontWeight: 600 }}>{game.teamB.name}</td>
                                                <td>{game.location || "—"}</td>
                                                <td>
                                                    <span className={`admin-badge ${game.status === "completed" ? "player" : game.status === "in_progress" ? "organizer" : game.status === "cancelled" ? "danger" : ""}`}>
                                                        {game.status}
                                                    </span>
                                                </td>
                                                <td>
                                                    {game.status === "completed"
                                                        ? `${game.teamA.score} - ${game.teamB.score}`
                                                        : "—"}
                                                </td>
                                                <td>
                                                    <div style={{ display: "flex", gap: 6 }}>
                                                        <button
                                                            className="admin-btn admin-btn-ghost admin-btn-sm"
                                                            onClick={() => openLiveStats(game)}
                                                            title="Record Live Stats"
                                                            style={{ color: "#ff1e00" }}
                                                        >
                                                            <i className="fa-solid fa-play-circle"></i>
                                                        </button>
                                                        {canUpdate && (
                                                            <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => { setEditTarget(game); setShowModal(true); }} title="Edit">
                                                                <i className="fa-solid fa-pen"></i>
                                                            </button>
                                                        )}
                                                        {canDelete && (
                                                            <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => deleteGame(game._id)} title="Delete Game" style={{ color: "#dc2626" }}>
                                                                <i className="fa-solid fa-trash"></i>
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <div className="games-card-list">
                                {filteredGames.slice((gamePage - 1) * GAMES_PER_PAGE, gamePage * GAMES_PER_PAGE).map(game => (
                                    <div key={game._id} className="games-card-item">
                                        <div className="games-card-item-title">{game.teamA.name} vs {game.teamB.name}</div>
                                        <div className="games-card-item-meta">
                                            <span>{new Date(game.date.split("T")[0] + "T12:00:00Z").toLocaleDateString()}{game.time ? ` · ${game.time}` : ""}</span>
                                            {game.location && <span>{game.location}</span>}
                                            {game.status === "completed" && <span>Score: {game.teamA.score} – {game.teamB.score}</span>}
                                        </div>
                                        <div style={{ marginBottom: 10 }}>
                                            <span className={`admin-badge ${game.status === "completed" ? "player" : game.status === "in_progress" ? "organizer" : game.status === "cancelled" ? "danger" : ""}`}>
                                                {game.status}
                                            </span>
                                        </div>
                                        <div className="games-card-item-actions">
                                            <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => openLiveStats(game)} style={{ color: "#ff1e00" }}>
                                                <i className="fa-solid fa-play-circle"></i> Live
                                            </button>
                                            {canUpdate && (
                                                <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => { setEditTarget(game); setShowModal(true); }}>
                                                    <i className="fa-solid fa-pen"></i> Edit
                                                </button>
                                            )}
                                            {canDelete && (
                                                <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => deleteGame(game._id)} style={{ color: "#dc2626" }}>
                                                    <i className="fa-solid fa-trash"></i>
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                            <AdminPagination
                                currentPage={gamePage}
                                totalPages={Math.ceil(filteredGames.length / GAMES_PER_PAGE)}
                                onPageChange={setGamePage}
                                totalItems={filteredGames.length}
                                itemsPerPage={GAMES_PER_PAGE}
                            />
                            </>
                        )}
                    </div>
                    )}
                </>
            )}
            {showModal && (
                <GameModal
                    initial={editTarget}
                    seasons={seasons}
                    leagues={leagues}
                    venues={venues}
                    scheduleDays={scheduleDays}
                    pageSelectedSeason={filterSeason}
                    pageSelectedLeague={filterLeague}
                    onClose={() => { setShowModal(false); setEditTarget(null); }}
                    onSave={handleSave}
                />
            )}
            {showLiveStats && liveStatsTarget && (
                <LiveStatsModal
                    game={liveStatsTarget}
                    onClose={() => { setShowLiveStats(false); setLiveStatsTarget(null); }}
                    onGameUpdate={() => fetchAllGames()}
                />
            )}
            {importModalOpen && (
                <GameCsvImportModal
                    onClose={() => setImportModalOpen(false)}
                    onImportDone={() => fetchAllGames()}
                />
            )}
            {startConfirmTarget && (
                <StartGameConfirmModal
                    game={startConfirmTarget}
                    onClose={() => setStartConfirmTarget(null)}
                    onConfirm={confirmStartGame}
                />
            )}
        </AdminLayout>
    );
}
