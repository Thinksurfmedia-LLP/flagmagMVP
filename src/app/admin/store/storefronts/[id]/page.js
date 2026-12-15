"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import AdminLayout from "@/components/AdminLayout";
import ConfirmModal from "@/components/ConfirmModal";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/AdminToast";

const STATUS_FILTERS = [
    { value: "all", label: "All" },
    { value: "unsettled", label: "Unsettled" },
    { value: "settled", label: "Settled" },
    { value: "void", label: "Void" },
    { value: "refunds", label: "Refunds" },
];

const formatMoney = (value) => `$${Number(value || 0).toFixed(2)}`;
const formatDate = (value) => (value ? new Date(value).toLocaleDateString() : "—");
const todayIso = () => new Date().toISOString().slice(0, 10);

const settingsFromStorefront = (sf) => ({
    name: sf.name,
    active: sf.active !== false,
    commissionPercent: String(sf.commissionPercent ?? 0),
    reservationMinutes: String(sf.reservationMinutes ?? 15),
    maxActiveHolds: String(sf.maxActiveHolds ?? 200),
    readLimitPerMinute: String(sf.readLimitPerMinute ?? 6000),
    writeLimitPerMinute: String(sf.writeLimitPerMinute ?? 600),
    maxUnsettledAmount: String(sf.maxUnsettledAmount ?? 0),
    allowedOrganizations: (sf.allowedOrganizations || []).map((o) => String(o._id || o)),
    includeUnassignedProducts: sf.includeUnassignedProducts !== false,
});

export default function StorefrontDetailPage({ params }) {
    const { id } = use(params);
    const { user } = useAuth();
    const { showSuccess, showError } = useToast();
    const isAdmin = user?.role === "admin";

    const [storefront, setStorefront] = useState(null);
    const [selection, setSelection] = useState(null);
    const [loading, setLoading] = useState(true);
    const [settings, setSettings] = useState(null);
    const [organizations, setOrganizations] = useState([]);
    const [savingSettings, setSavingSettings] = useState(false);

    const [rotateOpen, setRotateOpen] = useState(false);
    const [rotating, setRotating] = useState(false);
    const [newKey, setNewKey] = useState(null);
    const [keyCopied, setKeyCopied] = useState(false);

    const fetchDetail = useCallback(async () => {
        try {
            setLoading(true);
            const res = await fetch(`/api/store/storefronts/${id}`);
            const data = await res.json();
            if (!data.success) {
                showError(data.error || "Failed to load storefront");
                return;
            }
            setStorefront(data.data.storefront);
            setSelection(data.data.selection);
            setSettings(settingsFromStorefront(data.data.storefront));
        } catch {
            showError("Failed to load storefront");
        } finally {
            setLoading(false);
        }
    }, [id, showError]);

    useEffect(() => { fetchDetail(); }, [fetchDetail]);

    useEffect(() => {
        (async () => {
            try {
                const res = await fetch("/api/organizations?minimal=true");
                const data = await res.json();
                if (data.success) setOrganizations(data.data || []);
            } catch {
                showError("Failed to load organizations");
            }
        })();
    }, [showError]);

    const setSetting = (key) => (e) => {
        const value = e.target.type === "checkbox" ? e.target.checked : e.target.value;
        setSettings((s) => ({ ...s, [key]: value }));
    };

    const handleSaveSettings = async (e) => {
        e.preventDefault();
        setSavingSettings(true);
        try {
            const res = await fetch(`/api/store/storefronts/${id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...settings }),
            });
            const data = await res.json();
            if (data.success) {
                showSuccess("Settings saved");
                setStorefront(data.data.storefront);
                setSettings(settingsFromStorefront(data.data.storefront));
            } else {
                showError(data.error || "Save failed");
            }
        } catch {
            showError("Save failed");
        } finally {
            setSavingSettings(false);
        }
    };

    const patchKey = async (body) => {
        const res = await fetch(`/api/store/storefronts/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });
        return res.json();
    };

    const handleRotate = async () => {
        setRotating(true);
        try {
            const data = await patchKey({ action: "rotate_key" });
            if (data.success) {
                showSuccess("Key rotated");
                setNewKey(data.data.apiKey);
                setKeyCopied(false);
                setStorefront(data.data.storefront);
            } else {
                showError(data.error || "Rotate failed");
            }
        } catch {
            showError("Rotate failed");
        } finally {
            setRotating(false);
            setRotateOpen(false);
        }
    };

    const handleRevokePrevious = async () => {
        try {
            const data = await patchKey({ action: "revoke_previous_key" });
            if (data.success) {
                showSuccess("Previous key revoked");
                setStorefront(data.data.storefront);
            } else {
                showError(data.error || "Revoke failed");
            }
        } catch {
            showError("Revoke failed");
        }
    };

    const copyNewKey = async () => {
        try {
            await navigator.clipboard.writeText(newKey);
            setKeyCopied(true);
        } catch {
            showError("Copy failed. Select the key and copy it manually.");
        }
    };

    if (!isAdmin) {
        return (
            <AdminLayout title="Storefront">
                <div className="admin-empty">
                    <i className="fa-solid fa-lock"></i>
                    <p>You don&apos;t have permission to manage storefronts.</p>
                </div>
            </AdminLayout>
        );
    }

    if (loading || !storefront || !settings) {
        return (
            <AdminLayout title="Storefront">
                <div className="admin-loading"><div className="admin-spinner"></div>Loading storefront...</div>
            </AdminLayout>
        );
    }

    const previousActive = Boolean(storefront.previousKeyExpiresAt)
        && new Date(storefront.previousKeyExpiresAt) > new Date();

    return (
        <AdminLayout title={storefront.name}>
            <p style={{ marginBottom: 16 }}>
                <Link href="/admin/store/storefronts"><i className="fa-solid fa-arrow-left"></i> All storefronts</Link>
            </p>

            <div className="admin-card" style={{ marginBottom: 24 }}>
                <div className="admin-card-header"><h3>Settings</h3></div>
                <div style={{ padding: "20px 24px" }}>
                    <form onSubmit={handleSaveSettings}>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                <input type="checkbox" checked={settings.active} onChange={setSetting("active")} />
                                Active
                            </label>
                        </div>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label className="admin-form-label">Name *</label>
                            <input className="admin-form-input" value={settings.name} onChange={setSetting("name")} required maxLength={80} />
                        </div>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label className="admin-form-label">Commission %</label>
                            <input className="admin-form-input" type="number" step="0.01" min="0" max="100" value={settings.commissionPercent} onChange={setSetting("commissionPercent")} />
                        </div>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label className="admin-form-label">Reservation minutes (10–120)</label>
                            <input className="admin-form-input" type="number" step="1" min="10" max="120" value={settings.reservationMinutes} onChange={setSetting("reservationMinutes")} />
                        </div>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label className="admin-form-label">Max active holds (10–5000)</label>
                            <input className="admin-form-input" type="number" step="1" min="10" max="5000" value={settings.maxActiveHolds} onChange={setSetting("maxActiveHolds")} />
                        </div>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label className="admin-form-label">Read limit per minute</label>
                            <input className="admin-form-input" type="number" step="1" min="60" max="100000" value={settings.readLimitPerMinute} onChange={setSetting("readLimitPerMinute")} />
                        </div>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label className="admin-form-label">Write limit per minute</label>
                            <input className="admin-form-input" type="number" step="1" min="10" max="10000" value={settings.writeLimitPerMinute} onChange={setSetting("writeLimitPerMinute")} />
                        </div>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label className="admin-form-label">Max unsettled amount ($, 0 = no limit)</label>
                            <input className="admin-form-input" type="number" step="0.01" min="0" value={settings.maxUnsettledAmount} onChange={setSetting("maxUnsettledAmount")} />
                        </div>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label className="admin-form-label">Allowed organizations (none selected = no organization products unless unassigned is included)</label>
                            <select
                                className="admin-form-select"
                                multiple
                                size={Math.min(Math.max(organizations.length, 3), 10)}
                                value={settings.allowedOrganizations}
                                onChange={(e) => setSettings((s) => ({ ...s, allowedOrganizations: Array.from(e.target.selectedOptions, (o) => o.value) }))}
                            >
                                {organizations.map((org) => (
                                    <option key={org._id} value={String(org._id)}>{org.name}</option>
                                ))}
                            </select>
                            <div style={{ fontSize: 12, marginTop: 6 }}>
                                Selected: {settings.allowedOrganizations.length === 0 ? "none" : settings.allowedOrganizations.length}
                                {" · "}
                                <button type="button" className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => setSettings((s) => ({ ...s, allowedOrganizations: [] }))}>
                                    Clear
                                </button>
                            </div>
                        </div>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                <input type="checkbox" checked={settings.includeUnassignedProducts} onChange={setSetting("includeUnassignedProducts")} />
                                Include products with no organization
                            </label>
                        </div>
                        <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
                            <button type="submit" className="admin-btn admin-btn-primary" disabled={savingSettings}>
                                {savingSettings ? "Saving..." : "Save settings"}
                            </button>
                        </div>
                    </form>
                </div>
            </div>

            <div className="admin-card" style={{ marginBottom: 24 }}>
                <div className="admin-card-header"><h3>API key</h3></div>
                <div style={{ padding: "20px 24px" }}>
                    <p><code>sfk_{storefront.apiKeyPrefix}_…</code></p>
                    <p style={{ fontSize: 13 }}>Rotated: {formatDate(storefront.keyRotatedAt)}</p>
                    {previousActive && (
                        <p style={{ fontSize: 13 }}>
                            Previous key still valid until {formatDate(storefront.previousKeyExpiresAt)}.
                        </p>
                    )}
                    <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
                        <button className="admin-btn admin-btn-primary" onClick={() => setRotateOpen(true)}>
                            <i className="fa-solid fa-rotate"></i> Rotate key
                        </button>
                        {previousActive && (
                            <button className="admin-btn admin-btn-danger" onClick={handleRevokePrevious}>
                                <i className="fa-solid fa-ban"></i> Revoke previous key now
                            </button>
                        )}
                    </div>
                    {newKey && (
                        <div style={{ marginTop: 16 }}>
                            <p style={{ fontWeight: 600 }}>
                                Copy this key now — it won&apos;t be shown again. Put it in xFlag&apos;s FLAGMAG_STOREFRONT_KEY.
                            </p>
                            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                                <code style={{ wordBreak: "break-all", flex: 1, minWidth: 240 }}>{newKey}</code>
                                <button className="admin-btn admin-btn-primary" onClick={copyNewKey}>
                                    <i className="fa-solid fa-copy"></i> {keyCopied ? "Copied" : "Copy"}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <SelectionSection selection={selection} />

            <LedgerSection storefrontId={id} />

            <ConfirmModal
                open={rotateOpen}
                title="Rotate API key?"
                message="The old key keeps working for 24 hours. Update xFlag's FLAGMAG_STOREFRONT_KEY before then."
                confirmLabel="Rotate key"
                confirmingLabel="Rotating..."
                danger={false}
                confirming={rotating}
                onConfirm={handleRotate}
                onCancel={() => !rotating && setRotateOpen(false)}
            />
        </AdminLayout>
    );
}

function SelectionSection({ selection }) {
    const items = selection?.items || [];
    return (
        <div className="admin-card" style={{ marginBottom: 24 }}>
            <div className="admin-card-header">
                <h3>Selection ({items.length} of {selection?.max ?? 500})</h3>
            </div>
            {items.length === 0 ? (
                <div className="admin-empty">
                    <i className="fa-solid fa-box-open"></i>
                    <p>No products selected. Nothing is sellable in this storefront.</p>
                </div>
            ) : (
                <div style={{ overflowX: "auto" }}>
                    <table className="admin-table">
                        <thead>
                            <tr>
                                <th>Product</th>
                                <th>Featured</th>
                                <th>Sort</th>
                                <th>Sellable</th>
                            </tr>
                        </thead>
                        <tbody>
                            {items.map((item) => (
                                <tr key={item.productId}>
                                    <td style={{ fontWeight: 600 }}>{item.product?.name || "(product removed)"}</td>
                                    <td>{item.featured ? "Yes" : "No"}</td>
                                    <td>{item.sortOrder}</td>
                                    <td>{item.sellable ? "Yes" : "No"}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}

function LedgerSection({ storefrontId }) {
    const { showSuccess, showError } = useToast();
    const [status, setStatus] = useState("all");
    const [page, setPage] = useState(1);
    const [rows, setRows] = useState([]);
    const [meta, setMeta] = useState(null);
    const [totals, setTotals] = useState(null);
    const [batches, setBatches] = useState([]);
    const [selected, setSelected] = useState([]);
    const [loading, setLoading] = useState(true);
    const [settleForm, setSettleForm] = useState({ reference: "", settledAt: todayIso(), note: "" });
    const [settling, setSettling] = useState(false);

    const fetchLedger = useCallback(async () => {
        try {
            setLoading(true);
            const res = await fetch(`/api/store/storefronts/${storefrontId}/settlement?status=${status}&page=${page}`);
            const data = await res.json();
            if (!data.success) {
                showError(data.error || "Failed to load ledger");
                return;
            }
            setRows(data.data || []);
            setMeta(data.meta || null);
            setTotals(data.totals || null);
            setBatches(data.batches || []);
            setSelected([]);
        } catch {
            showError("Failed to load ledger");
        } finally {
            setLoading(false);
        }
    }, [storefrontId, status, page, showError]);

    useEffect(() => { fetchLedger(); }, [fetchLedger]);

    const unsettledRows = rows.filter((r) => r.settlementStatus === "unsettled");
    const allUnsettledSelected = unsettledRows.length > 0 && unsettledRows.every((r) => selected.includes(r.orderId));

    const toggleRow = (orderId) => {
        setSelected((s) => (s.includes(orderId) ? s.filter((x) => x !== orderId) : [...s, orderId]));
    };

    const toggleAll = () => {
        setSelected(allUnsettledSelected ? [] : unsettledRows.map((r) => r.orderId));
    };

    const handleSettle = async (e) => {
        e.preventDefault();
        if (selected.length === 0) {
            showError("Select at least one unsettled order");
            return;
        }
        setSettling(true);
        try {
            const res = await fetch(`/api/store/storefronts/${storefrontId}/settlement`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    orderIds: selected,
                    reference: settleForm.reference,
                    settledAt: new Date(`${settleForm.settledAt}T12:00:00`).toISOString(),
                    note: settleForm.note,
                }),
            });
            const data = await res.json();
            if (data.success) {
                const skipped = data.data.skipped?.length || 0;
                showSuccess(`Marked ${data.data.settledCount} order(s) settled${skipped ? `, ${skipped} skipped` : ""}`);
                setSettleForm({ reference: "", settledAt: todayIso(), note: "" });
                fetchLedger();
            } else {
                showError(data.error || "Settlement failed");
            }
        } catch {
            showError("Settlement failed");
        } finally {
            setSettling(false);
        }
    };

    return (
        <div className="admin-card" style={{ marginBottom: 24 }}>
            <div className="admin-card-header">
                <h3>Ledger</h3>
                <select className="admin-form-select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} style={{ maxWidth: 200 }}>
                    {STATUS_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
            </div>
            <div style={{ padding: "12px 24px", fontSize: 13, display: "flex", gap: 24, flexWrap: "wrap" }}>
                <span>Unsettled: {totals?.unsettled?.count ?? 0} · {formatMoney(totals?.unsettled?.amount)}</span>
                <span>Settled: {totals?.settled?.count ?? 0} · {formatMoney(totals?.settled?.amount)}</span>
                <span>Void: {totals?.void?.count ?? 0} · {formatMoney(totals?.void?.amount)}</span>
                <span>Cancelled after settlement: {totals?.cancelledAfterSettlement ?? 0}</span>
                <span>Refunds: {totals?.refunds ?? 0}</span>
            </div>
            <p style={{ padding: "0 24px", fontSize: 12 }}>Payment unverified by FlagMag: storefront payments are captured by the storefront&apos;s own PayPal.</p>

            {loading ? (
                <div className="admin-loading"><div className="admin-spinner"></div>Loading ledger...</div>
            ) : rows.length === 0 ? (
                <div className="admin-empty"><i className="fa-solid fa-receipt"></i><p>No ledger rows.</p></div>
            ) : (
                <div style={{ overflowX: "auto" }}>
                    <table className="admin-table">
                        <thead>
                            <tr>
                                <th><input type="checkbox" checked={allUnsettledSelected} onChange={toggleAll} disabled={unsettledRows.length === 0} aria-label="Select all unsettled" /></th>
                                <th>Order</th>
                                <th>Paid</th>
                                <th>Customer</th>
                                <th>Total</th>
                                <th>Owed</th>
                                <th>Status</th>
                                <th>Reference</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => (
                                <tr key={row.orderId}>
                                    <td>
                                        {row.settlementStatus === "unsettled" && (
                                            <input type="checkbox" checked={selected.includes(row.orderId)} onChange={() => toggleRow(row.orderId)} aria-label={`Select ${row.number}`} />
                                        )}
                                    </td>
                                    <td style={{ fontWeight: 600 }}>{row.number}</td>
                                    <td>{formatDate(row.paidAt)}</td>
                                    <td>{row.customerName || row.customerEmail}</td>
                                    <td>{formatMoney(row.total)}</td>
                                    <td>{formatMoney(row.amountOwed)}</td>
                                    <td>
                                        <span className="admin-badge">{row.settlementStatus}</span>
                                        {row.cancelledAfterSettlement && <span className="admin-badge admin-badge-muted"> cancelled after settlement</span>}
                                    </td>
                                    <td>{row.reference || "—"}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {meta && meta.pageCount > 1 && (
                <div style={{ display: "flex", gap: 8, padding: "12px 24px", alignItems: "center" }}>
                    <button className="admin-btn admin-btn-ghost admin-btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
                    <span style={{ fontSize: 13 }}>Page {meta.page} of {meta.pageCount}</span>
                    <button className="admin-btn admin-btn-ghost admin-btn-sm" disabled={page >= meta.pageCount} onClick={() => setPage((p) => p + 1)}>Next</button>
                </div>
            )}

            <div style={{ padding: "20px 24px", borderTop: "1px solid rgba(0,0,0,0.08)" }}>
                <h4 style={{ marginBottom: 12 }}>Mark selected as settled ({selected.length})</h4>
                <form onSubmit={handleSettle}>
                    <div className="admin-form-group" style={{ maxWidth: 400 }}>
                        <label className="admin-form-label">Reference *</label>
                        <input className="admin-form-input" value={settleForm.reference} onChange={(e) => setSettleForm((f) => ({ ...f, reference: e.target.value }))} required maxLength={100} />
                    </div>
                    <div className="admin-form-group" style={{ maxWidth: 400 }}>
                        <label className="admin-form-label">Settled on *</label>
                        <input className="admin-form-input" type="date" value={settleForm.settledAt} onChange={(e) => setSettleForm((f) => ({ ...f, settledAt: e.target.value }))} required />
                    </div>
                    <div className="admin-form-group" style={{ maxWidth: 400 }}>
                        <label className="admin-form-label">Note</label>
                        <input className="admin-form-input" value={settleForm.note} onChange={(e) => setSettleForm((f) => ({ ...f, note: e.target.value }))} maxLength={500} />
                    </div>
                    <button type="submit" className="admin-btn admin-btn-primary" disabled={settling || selected.length === 0}>
                        {settling ? "Settling..." : "Mark selected as settled"}
                    </button>
                </form>
            </div>

            <div style={{ padding: "0 24px 24px" }}>
                <h4 style={{ marginBottom: 12 }}>Settlement batches</h4>
                {batches.length === 0 ? (
                    <p style={{ fontSize: 13 }}>No batches yet.</p>
                ) : (
                    <table className="admin-table">
                        <thead>
                            <tr><th>Reference</th><th>Settled</th><th>Orders</th><th>Amount</th><th>Note</th></tr>
                        </thead>
                        <tbody>
                            {batches.map((b) => (
                                <tr key={b._id}>
                                    <td>{b.reference}</td>
                                    <td>{formatDate(b.settledAt)}</td>
                                    <td>{b.orderCount}</td>
                                    <td>{formatMoney(b.amount)}</td>
                                    <td>{b.note || "—"}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
}
