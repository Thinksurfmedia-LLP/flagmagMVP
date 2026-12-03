"use client";

import { useEffect, useMemo, useState } from "react";
import AdminLayout from "@/components/AdminLayout";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/AdminToast";
import { uploadImage } from "@/lib/uploadImage";
import { US_STATES } from "@/lib/store/usStates";
import { arrivalLabel } from "@/lib/store/shippingDates";

const MAX_TEXT = 5000;
const MAX_METHODS = 10;
const BLANK_METHOD = { name: "", type: "ship", price: 0, minDays: 3, maxDays: 6, active: true };
const CELL_INPUT = { width: "100%", minWidth: 70 };
const PICKUP_LABEL = "Pickup details will be emailed";

const snapshotOf = (form) => JSON.stringify(form);

function countTaxSet(rates) {
    return Object.values(rates).filter(v => v !== "" && v != null && Number(v) > 0).length;
}

function shippingPreview(method, now) {
    if (method.type === "pickup") return PICKUP_LABEL;
    return arrivalLabel({ ...method, minDays: Number(method.minDays), maxDays: Number(method.maxDays) }, now);
}

export default function StoreSettingsPage() {
    const { user } = useAuth();
    const { showSuccess, showError } = useToast();

    const [refundPolicy, setRefundPolicy] = useState("");
    const [sizeGuideText, setSizeGuideText] = useState("");
    const [sizeGuideImage, setSizeGuideImage] = useState("");
    const [shippingMethods, setShippingMethods] = useState([]);
    const [taxRates, setTaxRates] = useState({});
    const [giftWrap, setGiftWrap] = useState({ enabled: true, price: 5 });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [uploadingImage, setUploadingImage] = useState(false);
    const [taxSearch, setTaxSearch] = useState("");
    const [baseline, setBaseline] = useState(null);

    const isAdmin = user?.role === "admin";

    useEffect(() => {
        if (!isAdmin) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch("/api/store/settings");
                const data = await res.json();
                if (cancelled) return;
                if (data.success) {
                    const loaded = {
                        refundPolicy: data.data.refundPolicy || "",
                        sizeGuideText: data.data.sizeGuideText || "",
                        sizeGuideImage: data.data.sizeGuideImage || "",
                        shippingMethods: data.data.shippingMethods || [],
                        taxRates: data.data.taxRates || {},
                        giftWrap: data.data.giftWrap || { enabled: true, price: 5 },
                    };
                    setRefundPolicy(loaded.refundPolicy);
                    setSizeGuideText(loaded.sizeGuideText);
                    setSizeGuideImage(loaded.sizeGuideImage);
                    setShippingMethods(loaded.shippingMethods);
                    setTaxRates(loaded.taxRates);
                    setGiftWrap(loaded.giftWrap);
                    setBaseline(snapshotOf(loaded));
                } else {
                    showError(data.error || "Failed to load settings");
                }
            } catch {
                if (!cancelled) showError("Failed to load settings");
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [isAdmin, showError]);

    const visibleStates = useMemo(() => {
        const q = taxSearch.trim().toLowerCase();
        if (!q) return US_STATES;
        return US_STATES.filter(st => st.name.toLowerCase().includes(q) || st.code.toLowerCase().includes(q));
    }, [taxSearch]);

    const handleUpload = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setUploadingImage(true);
        try {
            setSizeGuideImage(await uploadImage(file));
        } catch (err) { showError(err.message); }
        finally { setUploadingImage(false); }
    };

    const updateMethod = (index, patch) =>
        setShippingMethods(list => list.map((m, i) => (i === index ? { ...m, ...patch } : m)));
    const removeMethod = (index) => setShippingMethods(list => list.filter((_, i) => i !== index));
    const addMethod = () => setShippingMethods(list => [...list, { ...BLANK_METHOD, sortOrder: list.length }]);
    const updateRate = (code, value) => setTaxRates(rates => ({ ...rates, [code]: value }));

    const handleSave = async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
            const res = await fetch("/api/store/settings", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    refundPolicy, sizeGuideText, sizeGuideImage,
                    shippingMethods: shippingMethods.map((m, i) => ({ ...m, sortOrder: i })),
                    taxRates,
                    giftWrap,
                }),
            });
            const data = await res.json();
            if (data.success) {
                showSuccess("Store settings saved");
                const saved = {
                    refundPolicy, sizeGuideText, sizeGuideImage,
                    shippingMethods: data.data.shippingMethods || [],
                    taxRates: data.data.taxRates || {},
                    giftWrap: data.data.giftWrap,
                };
                setShippingMethods(saved.shippingMethods);
                setTaxRates(saved.taxRates);
                setGiftWrap(saved.giftWrap);
                setBaseline(snapshotOf(saved));
            }
            else showError(data.error || "Save failed");
        } catch { showError("Save failed"); } finally { setSaving(false); }
    };

    if (!isAdmin) {
        return (
            <AdminLayout title="Store Settings">
                <div className="admin-empty">
                    <i className="fa-solid fa-lock"></i>
                    <p>You don&apos;t have permission to manage store settings.</p>
                </div>
            </AdminLayout>
        );
    }

    const isDirty = baseline !== null && snapshotOf({
        refundPolicy, sizeGuideText, sizeGuideImage, shippingMethods, taxRates, giftWrap,
    }) !== baseline;
    const taxSet = countTaxSet(taxRates);
    const now = new Date();

    return (
        <AdminLayout title="Store Settings">
            {loading ? (
                <div className="admin-card">
                    <div className="admin-loading"><div className="admin-spinner"></div>Loading settings...</div>
                </div>
            ) : (
                <form onSubmit={handleSave}>
                    <div className="admin-card">
                        <div className="admin-card-header"><h3>Product page content</h3></div>
                        <p className="admin-section-desc admin-card-desc">Refund policy and size guide shown on every product page.</p>
                        <div className="admin-settings-body">
                            <div className="admin-form-group" style={{ maxWidth: 720 }}>
                                <label className="admin-form-label" htmlFor="store-refund-policy">Refund Policy</label>
                                <textarea
                                    id="store-refund-policy"
                                    className="admin-form-input"
                                    rows={6}
                                    maxLength={MAX_TEXT}
                                    value={refundPolicy}
                                    onChange={e => setRefundPolicy(e.target.value)}
                                    placeholder="Shown in the Refund Policy accordion on every product page"
                                />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 720 }}>
                                <label className="admin-form-label" htmlFor="store-size-guide-text">Size &amp; Fit Guide text</label>
                                <textarea
                                    id="store-size-guide-text"
                                    className="admin-form-input"
                                    rows={8}
                                    maxLength={MAX_TEXT}
                                    value={sizeGuideText}
                                    onChange={e => setSizeGuideText(e.target.value)}
                                    placeholder="Shown in the size guide popup. Line breaks are kept."
                                />
                            </div>
                            <div className="admin-form-group" style={{ maxWidth: 720 }}>
                                <span className="admin-form-label">Size guide image</span>
                                <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                                    {sizeGuideImage && <img src={sizeGuideImage} alt="" style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 4 }} />}
                                    <label className="admin-btn admin-btn-ghost" htmlFor="store-size-guide-image" style={{ cursor: "pointer", marginBottom: 0 }}>
                                        <i className="fa-solid fa-upload"></i>
                                        {uploadingImage ? "Uploading..." : "Upload Image"}
                                    </label>
                                    <input id="store-size-guide-image" type="file" accept="image/*" onChange={handleUpload} hidden disabled={uploadingImage} />
                                    {sizeGuideImage && (
                                        <button type="button" className="admin-btn admin-btn-danger admin-btn-sm" onClick={() => setSizeGuideImage("")}>Remove</button>
                                    )}
                                </div>
                                <div style={{ marginTop: 6, fontSize: 12, color: "#dc2626" }}>Max file size: 1MB</div>
                            </div>
                        </div>
                    </div>

                    <div className="admin-card">
                        <div className="admin-card-header"><h3>Shipping methods</h3></div>
                        <p className="admin-section-desc admin-card-desc">What buyers can choose at checkout. Delivery times are business days (Mon–Fri).</p>
                        <div className="admin-settings-body">
                            <div style={{ overflowX: "auto", maxWidth: 960 }}>
                                <table className="admin-table admin-ship-table">
                                    <thead>
                                        <tr>
                                            <th rowSpan={2}>Name</th>
                                            <th rowSpan={2}>Type</th>
                                            <th rowSpan={2}>Price</th>
                                            <th colSpan={2} className="group-head">Delivery time (business days)</th>
                                            <th rowSpan={2}>Active</th>
                                            <th rowSpan={2}></th>
                                        </tr>
                                        <tr>
                                            <th className="sub-head">Min</th>
                                            <th className="sub-head">Max</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {shippingMethods.map((m, i) => (
                                            <tr key={m._id || `new-${i}`}>
                                                <td>
                                                    <input className="admin-form-input" style={{ ...CELL_INPUT, minWidth: 160 }} aria-label="Method name" maxLength={60} value={m.name} onChange={e => updateMethod(i, { name: e.target.value })} />
                                                    <div className="admin-ship-preview">Buyers see: {shippingPreview(m, now)}</div>
                                                </td>
                                                <td>
                                                    <select className="admin-form-input" aria-label="Method type" value={m.type} onChange={e => updateMethod(i, { type: e.target.value })}>
                                                        <option value="ship">Ship</option>
                                                        <option value="pickup">Pickup</option>
                                                    </select>
                                                </td>
                                                <td>
                                                    <span className="admin-input-affix is-prefix">
                                                        <span aria-hidden="true">$</span>
                                                        <input className="admin-form-input" style={CELL_INPUT} type="number" min="0" max="1000" step="0.01" aria-label="Price" value={m.price} onChange={e => updateMethod(i, { price: e.target.value })} />
                                                    </span>
                                                </td>
                                                {m.type === "pickup" ? (
                                                    <>
                                                        <td className="day-cell">—</td>
                                                        <td className="day-cell">—</td>
                                                    </>
                                                ) : (
                                                    <>
                                                        <td><input className="admin-form-input" style={CELL_INPUT} type="number" min="0" max="60" step="1" aria-label="Min days" value={m.minDays} onChange={e => updateMethod(i, { minDays: e.target.value })} /></td>
                                                        <td><input className="admin-form-input" style={CELL_INPUT} type="number" min="0" max="60" step="1" aria-label="Max days" value={m.maxDays} onChange={e => updateMethod(i, { maxDays: e.target.value })} /></td>
                                                    </>
                                                )}
                                                <td><input type="checkbox" aria-label="Active" checked={m.active} onChange={e => updateMethod(i, { active: e.target.checked })} /></td>
                                                <td><button type="button" className="admin-btn admin-btn-danger admin-btn-sm" onClick={() => removeMethod(i)}>Remove</button></td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            <button type="button" className="admin-btn admin-btn-ghost" style={{ marginTop: 8 }} onClick={addMethod} disabled={shippingMethods.length >= MAX_METHODS}>
                                <i className="fa-solid fa-plus"></i> Add method
                            </button>
                        </div>
                    </div>

                    <div className="admin-card">
                        <div className="admin-card-header"><h3>Tax by state</h3></div>
                        <p className="admin-section-desc admin-card-desc">Sales tax charged on items after discounts, plus gift wrap. Leave blank for no tax.</p>
                        <div className="admin-settings-body">
                            <div className="admin-tax-toolbar">
                                <input
                                    type="search"
                                    className="admin-form-input"
                                    aria-label="Search states"
                                    placeholder="Search by state name or code"
                                    value={taxSearch}
                                    onChange={e => setTaxSearch(e.target.value)}
                                />
                                <span className="admin-tax-count">{taxSet} {taxSet === 1 ? "state has" : "states have"} tax set</span>
                            </div>
                            <div className="admin-tax-grid">
                                {visibleStates.map(st => (
                                    <div className="admin-form-group" key={st.code}>
                                        <label className="admin-form-label" htmlFor={`tax-${st.code}`}>{st.name}</label>
                                        <span className="admin-input-affix is-suffix">
                                            <input
                                                id={`tax-${st.code}`}
                                                className="admin-form-input"
                                                type="number" min="0" max="20" step="0.01"
                                                value={taxRates[st.code] ?? ""}
                                                onChange={e => updateRate(st.code, e.target.value)}
                                            />
                                            <span aria-hidden="true">%</span>
                                        </span>
                                    </div>
                                ))}
                            </div>
                            {visibleStates.length === 0 && <p className="admin-section-desc" style={{ marginBottom: 0 }}>No states match &ldquo;{taxSearch}&rdquo;.</p>}
                        </div>
                    </div>

                    <div className="admin-card">
                        <div className="admin-card-header"><h3>Gift wrap</h3></div>
                        <p className="admin-section-desc admin-card-desc">Optional add-on buyers can tick at checkout.</p>
                        <div className="admin-settings-body">
                            <div style={{ display: "flex", alignItems: "center", gap: 24, flexWrap: "wrap" }}>
                                <label htmlFor="gift-wrap-enabled" className="admin-toggle">
                                    <input id="gift-wrap-enabled" type="checkbox" checked={giftWrap.enabled} onChange={e => setGiftWrap(g => ({ ...g, enabled: e.target.checked }))} />
                                    <span className="admin-toggle-track" aria-hidden="true"></span>
                                    Offer gift wrap
                                </label>
                                <label htmlFor="gift-wrap-price" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, color: giftWrap.enabled ? "#1a1d26" : "#9a9eae" }}>
                                    Price
                                    <span className="admin-input-affix is-prefix" style={{ width: 110 }}>
                                        <span aria-hidden="true">$</span>
                                        <input id="gift-wrap-price" className="admin-form-input" type="number" min="0" max="100" step="0.01" disabled={!giftWrap.enabled} value={giftWrap.price} onChange={e => setGiftWrap(g => ({ ...g, price: e.target.value }))} />
                                    </span>
                                </label>
                            </div>
                        </div>
                    </div>

                    <div className={`admin-save-bar${isDirty ? " is-dirty" : ""}`}>
                        <span className="admin-save-status" role="status">{isDirty ? "You have unsaved changes" : "All changes saved"}</span>
                        <button type="submit" className="admin-btn admin-btn-primary" disabled={saving || uploadingImage}>
                            {saving ? "Saving..." : "Save Settings"}
                        </button>
                    </div>
                </form>
            )}
        </AdminLayout>
    );
}
