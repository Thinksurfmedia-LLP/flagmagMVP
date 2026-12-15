"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import AdminLayout from "@/components/AdminLayout";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/AdminToast";

const EMPTY_FORM = {
    name: "",
    slug: "",
    orderNumberPrefix: "",
    commissionPercent: "0",
    reservationMinutes: "15",
    maxUnsettledAmount: "2000",
};

const formatMoney = (value) => `$${Number(value || 0).toFixed(2)}`;

export default function StorefrontsPage() {
    const { user } = useAuth();
    const { showSuccess, showError } = useToast();

    const [storefronts, setStorefronts] = useState([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [form, setForm] = useState(EMPTY_FORM);
    const [saving, setSaving] = useState(false);
    const [createdKey, setCreatedKey] = useState(null);
    const [copied, setCopied] = useState(false);

    const isAdmin = user?.role === "admin";
    const setField = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

    const fetchStorefronts = useCallback(async () => {
        try {
            setLoading(true);
            const res = await fetch("/api/store/storefronts");
            const data = await res.json();
            if (data.success) setStorefronts(data.data || []);
            else showError(data.error || "Failed to load storefronts");
        } catch {
            showError("Failed to load storefronts");
        } finally {
            setLoading(false);
        }
    }, [showError]);

    useEffect(() => { fetchStorefronts(); }, [fetchStorefronts]);

    const handleCreate = async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
            const res = await fetch("/api/store/storefronts", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: form.name,
                    slug: form.slug,
                    orderNumberPrefix: form.orderNumberPrefix,
                    commissionPercent: form.commissionPercent,
                    reservationMinutes: form.reservationMinutes,
                    maxUnsettledAmount: form.maxUnsettledAmount,
                }),
            });
            const data = await res.json();
            if (data.success) {
                showSuccess("Storefront created");
                setCreatedKey({ name: data.data.storefront.name, key: data.data.apiKey });
                setCopied(false);
                setForm(EMPTY_FORM);
                setShowForm(false);
                fetchStorefronts();
            } else {
                showError(data.error || "Create failed");
            }
        } catch {
            showError("Create failed");
        } finally {
            setSaving(false);
        }
    };

    const copyKey = async () => {
        if (!createdKey) return;
        try {
            await navigator.clipboard.writeText(createdKey.key);
            setCopied(true);
        } catch {
            showError("Copy failed. Select the key and copy it manually.");
        }
    };

    if (!isAdmin) {
        return (
            <AdminLayout title="Storefronts">
                <div className="admin-empty">
                    <i className="fa-solid fa-lock"></i>
                    <p>You don&apos;t have permission to manage storefronts.</p>
                </div>
            </AdminLayout>
        );
    }

    return (
        <AdminLayout title="Storefronts">
            {createdKey && (
                <div className="admin-card" style={{ marginBottom: 24, borderColor: "#f5a524" }}>
                    <div className="admin-card-header">
                        <h3>API key for {createdKey.name}</h3>
                        <button className="admin-btn admin-btn-ghost" onClick={() => setCreatedKey(null)}>
                            <i className="fa-solid fa-xmark"></i> Dismiss
                        </button>
                    </div>
                    <div style={{ padding: "20px 24px" }}>
                        <p style={{ fontWeight: 600, marginBottom: 12 }}>
                            Copy this key now — it won&apos;t be shown again. Put it in xFlag&apos;s FLAGMAG_STOREFRONT_KEY.
                        </p>
                        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                            <code style={{ wordBreak: "break-all", flex: 1, minWidth: 240 }}>{createdKey.key}</code>
                            <button className="admin-btn admin-btn-primary" onClick={copyKey}>
                                <i className="fa-solid fa-copy"></i> {copied ? "Copied" : "Copy"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showForm && (
                <div className="admin-card" style={{ marginBottom: 24 }}>
                    <div className="admin-card-header">
                        <h3>New Storefront</h3>
                        <button className="admin-btn admin-btn-ghost" onClick={() => setShowForm(false)}>
                            <i className="fa-solid fa-xmark"></i> Cancel
                        </button>
                    </div>
                    <div style={{ padding: "20px 24px" }}>
                        <form onSubmit={handleCreate}>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Name *</label>
                                <input className="admin-form-input" value={form.name} onChange={setField("name")} required maxLength={80} />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Slug *</label>
                                <input className="admin-form-input" value={form.slug} onChange={setField("slug")} placeholder="e.g. xflag" required />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Order prefix *</label>
                                <input className="admin-form-input" value={form.orderNumberPrefix} onChange={setField("orderNumberPrefix")} placeholder="e.g. XF-" required />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Commission %</label>
                                <input className="admin-form-input" type="number" step="0.01" min="0" max="100" value={form.commissionPercent} onChange={setField("commissionPercent")} />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Reservation minutes</label>
                                <input className="admin-form-input" type="number" step="1" min="10" max="120" value={form.reservationMinutes} onChange={setField("reservationMinutes")} />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Max unsettled amount ($, 0 = no limit)</label>
                                <input className="admin-form-input" type="number" step="0.01" min="0" value={form.maxUnsettledAmount} onChange={setField("maxUnsettledAmount")} />
                            </div>
                            <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
                                <button type="submit" className="admin-btn admin-btn-primary" disabled={saving}>
                                    {saving ? "Creating..." : "Create Storefront"}
                                </button>
                                <button type="button" className="admin-btn admin-btn-ghost" onClick={() => setShowForm(false)}>Cancel</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            <div className="admin-card">
                <div className="admin-card-header">
                    <h3>Storefronts ({storefronts.length})</h3>
                    {!showForm && (
                        <button className="admin-btn admin-btn-primary" onClick={() => setShowForm(true)}>
                            <i className="fa-solid fa-plus"></i> New storefront
                        </button>
                    )}
                </div>

                {loading ? (
                    <div className="admin-loading"><div className="admin-spinner"></div>Loading storefronts...</div>
                ) : storefronts.length === 0 ? (
                    <div className="admin-empty">
                        <i className="fa-solid fa-store"></i>
                        <p>No storefronts yet.</p>
                    </div>
                ) : (
                    <div style={{ overflowX: "auto" }}>
                        <table className="admin-table">
                            <thead>
                                <tr>
                                    <th>Name</th>
                                    <th>Slug</th>
                                    <th>Active</th>
                                    <th>Key</th>
                                    <th>Order prefix</th>
                                    <th>Commission</th>
                                    <th>Selected</th>
                                    <th>Unsettled</th>
                                    <th style={{ width: 90 }}>Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {storefronts.map((sf) => (
                                    <tr key={sf._id}>
                                        <td style={{ fontWeight: 600 }}>{sf.name}</td>
                                        <td>{sf.slug}</td>
                                        <td>
                                            <span className={`admin-badge ${sf.active ? "admin-badge-success" : "admin-badge-muted"}`}>
                                                {sf.active ? "Active" : "Inactive"}
                                            </span>
                                        </td>
                                        <td><code>sfk_{sf.apiKeyPrefix}_…</code></td>
                                        <td>{sf.orderNumberPrefix}</td>
                                        <td>{sf.commissionPercent}%</td>
                                        <td>{sf.selectedCount}</td>
                                        <td>{sf.unsettled?.count || 0} · {formatMoney(sf.unsettled?.amount)}</td>
                                        <td>
                                            <Link className="admin-btn admin-btn-ghost admin-btn-sm" href={`/admin/store/storefronts/${sf._id}`} title="Manage">
                                                <i className="fa-solid fa-arrow-right"></i> Manage
                                            </Link>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </AdminLayout>
    );
}
