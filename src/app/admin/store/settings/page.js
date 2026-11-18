"use client";

import { useEffect, useState } from "react";
import AdminLayout from "@/components/AdminLayout";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/AdminToast";
import { uploadImage } from "@/lib/uploadImage";
import { US_STATES } from "@/lib/store/usStates";

const MAX_TEXT = 5000;
const MAX_METHODS = 10;
const BLANK_METHOD = { name: "", type: "ship", price: 0, minDays: 3, maxDays: 6, active: true };
const CELL_INPUT = { width: "100%", minWidth: 70 };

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
                    setRefundPolicy(data.data.refundPolicy || "");
                    setSizeGuideText(data.data.sizeGuideText || "");
                    setSizeGuideImage(data.data.sizeGuideImage || "");
                    setShippingMethods(data.data.shippingMethods || []);
                    setTaxRates(data.data.taxRates || {});
                    setGiftWrap(data.data.giftWrap || { enabled: true, price: 5 });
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
                setShippingMethods(data.data.shippingMethods || []);
                setTaxRates(data.data.taxRates || {});
                setGiftWrap(data.data.giftWrap);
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

    return (
        <AdminLayout title="Store Settings">
            <div className="admin-card">
                <div className="admin-card-header">
                    <h3>Product page content</h3>
                </div>
                {loading ? (
                    <div className="admin-loading"><div className="admin-spinner"></div>Loading settings...</div>
                ) : (
                    <div style={{ padding: "20px 24px" }}>
                        <form onSubmit={handleSave}>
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
                                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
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
                            <h3 style={{ marginTop: 32 }}>Shipping methods</h3>
                            <div style={{ overflowX: "auto", maxWidth: 960 }}>
                                <table className="admin-table">
                                    <thead>
                                        <tr>
                                            <th>Name</th><th>Type</th><th>Price ($)</th><th>Min days</th><th>Max days</th><th>Active</th><th></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {shippingMethods.map((m, i) => (
                                            <tr key={m._id || `new-${i}`}>
                                                <td><input className="admin-form-input" style={{ ...CELL_INPUT, minWidth: 160 }} aria-label="Method name" maxLength={60} value={m.name} onChange={e => updateMethod(i, { name: e.target.value })} /></td>
                                                <td>
                                                    <select className="admin-form-input" aria-label="Method type" value={m.type} onChange={e => updateMethod(i, { type: e.target.value })}>
                                                        <option value="ship">Ship</option>
                                                        <option value="pickup">Pickup</option>
                                                    </select>
                                                </td>
                                                <td><input className="admin-form-input" style={CELL_INPUT} type="number" min="0" max="1000" step="0.01" aria-label="Price" value={m.price} onChange={e => updateMethod(i, { price: e.target.value })} /></td>
                                                <td><input className="admin-form-input" style={CELL_INPUT} type="number" min="0" max="60" step="1" aria-label="Min days" value={m.minDays} onChange={e => updateMethod(i, { minDays: e.target.value })} /></td>
                                                <td><input className="admin-form-input" style={CELL_INPUT} type="number" min="0" max="60" step="1" aria-label="Max days" value={m.maxDays} onChange={e => updateMethod(i, { maxDays: e.target.value })} /></td>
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

                            <h3 style={{ marginTop: 32 }}>Tax by state (%)</h3>
                            <p style={{ fontSize: 12, color: "#6b7280" }}>0 to 20, up to two decimals. Blank means no tax.</p>
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 12, maxWidth: 960 }}>
                                {US_STATES.map(st => (
                                    <div className="admin-form-group" key={st.code} style={{ marginBottom: 0 }}>
                                        <label className="admin-form-label" htmlFor={`tax-${st.code}`}>{st.name}</label>
                                        <input
                                            id={`tax-${st.code}`}
                                            className="admin-form-input"
                                            type="number" min="0" max="20" step="0.01"
                                            value={taxRates[st.code] ?? ""}
                                            onChange={e => updateRate(st.code, e.target.value)}
                                        />
                                    </div>
                                ))}
                            </div>

                            <h3 style={{ marginTop: 32 }}>Gift wrap</h3>
                            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                                <label htmlFor="gift-wrap-enabled" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                    <input id="gift-wrap-enabled" type="checkbox" checked={giftWrap.enabled} onChange={e => setGiftWrap(g => ({ ...g, enabled: e.target.checked }))} />
                                    Offer gift wrap
                                </label>
                                <label htmlFor="gift-wrap-price" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                    Price ($)
                                    <input id="gift-wrap-price" className="admin-form-input" style={{ width: 100 }} type="number" min="0" max="100" step="0.01" value={giftWrap.price} onChange={e => setGiftWrap(g => ({ ...g, price: e.target.value }))} />
                                </label>
                            </div>

                            <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
                                <button type="submit" className="admin-btn admin-btn-primary" disabled={saving || uploadingImage}>
                                    {saving ? "Saving..." : "Save Settings"}
                                </button>
                            </div>
                        </form>
                    </div>
                )}
            </div>
        </AdminLayout>
    );
}
