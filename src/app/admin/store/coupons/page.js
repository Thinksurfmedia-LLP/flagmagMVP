"use client";

import { useCallback, useEffect, useState } from "react";
import AdminLayout from "@/components/AdminLayout";
import ConfirmModal from "@/components/ConfirmModal";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/AdminToast";
import { nyStartOfDayIso, nyEndOfDayIso, nyDateOf } from "@/lib/store/storeDates";

const EMPTY_FORM = { code: "", type: "percent", value: "", minSubtotal: "", startsAt: "", endsAt: "", maxUses: "", active: true };

const formatValue = (c) => (c.type === "percent" ? `${c.value}%` : `$${Number(c.value).toFixed(2)}`);
const formatDates = (c) => {
    const start = nyDateOf(c.startsAt);
    const end = nyDateOf(c.endsAt);
    if (!start && !end) return "Always";
    return `${start || "…"} → ${end || "…"}`;
};

export default function StoreCouponsPage() {
    const { user } = useAuth();
    const { showSuccess, showError } = useToast();

    const [coupons, setCoupons] = useState([]);
    const [loading, setLoading] = useState(true);

    const [showForm, setShowForm] = useState(false);
    const [editTarget, setEditTarget] = useState(null);
    const [form, setForm] = useState(EMPTY_FORM);
    const [saving, setSaving] = useState(false);

    const [deactivateTarget, setDeactivateTarget] = useState(null);
    const [deactivating, setDeactivating] = useState(false);

    const isAdmin = user?.role === "admin";
    const setField = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

    const fetchCoupons = useCallback(async () => {
        try {
            setLoading(true);
            const res = await fetch("/api/store/coupons");
            const data = await res.json();
            if (data.success) setCoupons(data.data || []);
            else showError(data.error || "Failed to load coupons");
        } catch { showError("Failed to load coupons"); } finally { setLoading(false); }
    }, [showError]);

    useEffect(() => { fetchCoupons(); }, [fetchCoupons]);

    const openCreate = () => {
        setEditTarget(null);
        setForm(EMPTY_FORM);
        setShowForm(true);
    };

    const openEdit = (coupon) => {
        setEditTarget(coupon);
        setForm({
            code: coupon.code,
            type: coupon.type,
            value: String(coupon.value),
            minSubtotal: coupon.minSubtotal ? String(coupon.minSubtotal) : "",
            startsAt: nyDateOf(coupon.startsAt),
            endsAt: nyDateOf(coupon.endsAt),
            maxUses: coupon.maxUses == null ? "" : String(coupon.maxUses),
            active: coupon.active !== false,
        });
        setShowForm(true);
    };

    const closeForm = () => { setShowForm(false); setEditTarget(null); };

    const handleSave = async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
            const url = editTarget ? `/api/store/coupons/${editTarget._id}` : "/api/store/coupons";
            const res = await fetch(url, {
                method: editTarget ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    code: form.code,
                    type: form.type,
                    value: form.value,
                    minSubtotal: form.minSubtotal,
                    startsAt: nyStartOfDayIso(form.startsAt),
                    endsAt: nyEndOfDayIso(form.endsAt),
                    maxUses: form.maxUses,
                    active: form.active === true,
                }),
            });
            const data = await res.json();
            if (data.success) {
                showSuccess(editTarget ? "Coupon updated" : "Coupon created");
                closeForm();
                fetchCoupons();
            } else {
                showError(data.error || "Save failed");
            }
        } catch { showError("Save failed"); } finally { setSaving(false); }
    };

    const handleDeactivate = async () => {
        if (!deactivateTarget) return;
        setDeactivating(true);
        try {
            const res = await fetch(`/api/store/coupons/${deactivateTarget._id}`, { method: "DELETE" });
            const data = await res.json();
            if (data.success) {
                showSuccess("Coupon deactivated");
                fetchCoupons();
            } else {
                showError(data.error || "Deactivate failed");
            }
        } catch { showError("Deactivate failed"); } finally {
            setDeactivating(false);
            setDeactivateTarget(null);
        }
    };

    if (!isAdmin) {
        return (
            <AdminLayout title="Store Coupons">
                <div className="admin-empty">
                    <i className="fa-solid fa-lock"></i>
                    <p>You don&apos;t have permission to manage store coupons.</p>
                </div>
            </AdminLayout>
        );
    }

    return (
        <AdminLayout title="Store Coupons">
            {showForm && (
                <div className="admin-card" style={{ marginBottom: 24 }}>
                    <div className="admin-card-header">
                        <h3>{editTarget ? "Edit Coupon" : "Add Coupon"}</h3>
                        <button className="admin-btn admin-btn-ghost" onClick={closeForm}>
                            <i className="fa-solid fa-xmark"></i> Cancel
                        </button>
                    </div>
                    <div style={{ padding: "20px 24px" }}>
                        <form onSubmit={handleSave}>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Code *</label>
                                <input className="admin-form-input" value={form.code} onChange={setField("code")} placeholder="e.g. SAVE10" required />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Type *</label>
                                <select className="admin-form-input" value={form.type} onChange={setField("type")}>
                                    <option value="percent">Percent off</option>
                                    <option value="fixed">Fixed amount off</option>
                                </select>
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">{form.type === "percent" ? "Percent (1-100) *" : "Amount ($) *"}</label>
                                <input className="admin-form-input" type="number" step="0.01" min={form.type === "percent" ? 1 : 0.01} max={form.type === "percent" ? 100 : undefined} value={form.value} onChange={setField("value")} required />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Minimum subtotal ($)</label>
                                <input className="admin-form-input" type="number" step="0.01" min="0" value={form.minSubtotal} onChange={setField("minSubtotal")} placeholder="0" />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Starts (store time, optional)</label>
                                <input className="admin-form-input" type="date" value={form.startsAt} onChange={setField("startsAt")} />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Ends (end of day, store time, optional)</label>
                                <input className="admin-form-input" type="date" value={form.endsAt} onChange={setField("endsAt")} />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label className="admin-form-label">Max uses (blank = unlimited)</label>
                                <input className="admin-form-input" type="number" step="1" min="1" value={form.maxUses} onChange={setField("maxUses")} />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 400 }}>
                                <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <input type="checkbox" checked={form.active} onChange={e => setForm((f) => ({ ...f, active: e.target.checked }))} />
                                    Active
                                </label>
                            </div>
                            <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
                                <button type="submit" className="admin-btn admin-btn-primary" disabled={saving}>
                                    {saving ? "Saving..." : editTarget ? "Update Coupon" : "Create Coupon"}
                                </button>
                                <button type="button" className="admin-btn admin-btn-ghost" onClick={closeForm}>Cancel</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            <div className="admin-card">
                <div className="admin-card-header">
                    <h3>Coupons ({coupons.length})</h3>
                    {!showForm && (
                        <button className="admin-btn admin-btn-primary" onClick={openCreate}>
                            <i className="fa-solid fa-plus"></i> Add Coupon
                        </button>
                    )}
                </div>

                {loading ? (
                    <div className="admin-loading"><div className="admin-spinner"></div>Loading coupons...</div>
                ) : coupons.length === 0 ? (
                    <div className="admin-empty">
                        <i className="fa-solid fa-ticket"></i>
                        <p>No coupons yet.</p>
                    </div>
                ) : (
                    <div style={{ overflowX: "auto" }}>
                        <table className="admin-table">
                            <thead>
                                <tr>
                                    <th>Code</th>
                                    <th>Discount</th>
                                    <th>Min subtotal</th>
                                    <th>Dates (store time)</th>
                                    <th>Uses</th>
                                    <th>Active</th>
                                    <th style={{ width: 120 }}>Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {coupons.map(coupon => (
                                    <tr key={coupon._id}>
                                        <td style={{ fontWeight: 600 }}>{coupon.code}</td>
                                        <td>{formatValue(coupon)}</td>
                                        <td>{coupon.minSubtotal ? `$${Number(coupon.minSubtotal).toFixed(2)}` : "—"}</td>
                                        <td>{formatDates(coupon)}</td>
                                        <td>{coupon.usedCount || 0}/{coupon.maxUses == null ? "∞" : coupon.maxUses}</td>
                                        <td>{coupon.active ? "Yes" : "No"}</td>
                                        <td>
                                            <div style={{ display: "flex", gap: 6 }}>
                                                <button className="admin-btn admin-btn-ghost admin-btn-sm" title="Edit" onClick={() => openEdit(coupon)}>
                                                    <i className="fa-solid fa-pen"></i>
                                                </button>
                                                {coupon.active && (
                                                    <button className="admin-btn admin-btn-danger admin-btn-sm" title="Deactivate" onClick={() => setDeactivateTarget(coupon)}>
                                                        <i className="fa-solid fa-ban"></i>
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            <ConfirmModal
                open={!!deactivateTarget}
                title="Deactivate coupon?"
                message={deactivateTarget ? `"${deactivateTarget.code}" will stop working at checkout. You can re-activate it by editing.` : ""}
                confirming={deactivating}
                onConfirm={handleDeactivate}
                onCancel={() => !deactivating && setDeactivateTarget(null)}
            />
        </AdminLayout>
    );
}
