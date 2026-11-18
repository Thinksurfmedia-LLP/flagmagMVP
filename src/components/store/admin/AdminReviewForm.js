"use client";

import { useEffect, useState } from "react";
import { REVIEW_TOPICS } from "@/lib/store/reviewInput";
import { nyDateOf, nyStartOfDayIso } from "@/lib/store/storeDates";

const FTC_NOTICE = "Only enter genuine customer feedback (US FTC rule on fake reviews, 2024).";
const MAX_PRODUCT_PAGES = 50;
const HALF_DAY_MS = 12 * 60 * 60 * 1000;
const COMFORT_OPTIONS = [["", "Not specified"], ["1", "Uncomfortable"], ["2", "Average"], ["3", "Very Comfortable"]];
const FIT_OPTIONS = [["", "Not specified"], ["small", "Too small"], ["true", "True to size"], ["large", "Too large"]];

const todayNy = () => nyDateOf(new Date().toISOString());
// Noon New York time on the chosen date, as an ISO instant (keeps the date stable across timezones).
const noonNyIso = (ymd) => {
    const start = nyStartOfDayIso(ymd);
    return start ? new Date(Date.parse(start) + HALF_DAY_MS).toISOString() : null;
};

const buildInitial = (review, productId) => ({
    productId: review?.product?._id || review?.product || productId || "",
    authorName: review?.authorName || "",
    reviewedAt: review?.reviewedAt ? nyDateOf(review.reviewedAt) : todayNy(),
    rating: review?.rating ? String(review.rating) : "",
    recommend: typeof review?.recommend === "boolean" ? (review.recommend ? "yes" : "no") : "",
    comfort: review?.comfort ? String(review.comfort) : "",
    fit: review?.fit || "",
    topics: review?.topics || [],
    title: review?.title || "",
    body: review?.body || "",
});

// Active products for the select. The catalog endpoint pages at 12, so walk the pages.
async function loadActiveProducts() {
    const all = [];
    for (let page = 1; page <= MAX_PRODUCT_PAGES; page++) {
        const res = await fetch(`/api/store/products?scope=admin&status=active&page=${page}`);
        const data = await res.json();
        if (!data.success) throw new Error(data.error || "Failed to load products");
        all.push(...(data.data || []));
        if (page >= (data.meta?.pageCount || 1)) break;
    }
    return all;
}

export default function AdminReviewForm({ review = null, productId = "", onSaved, onCancel, showError }) {
    const [form, setForm] = useState(() => buildInitial(review, productId));
    const [products, setProducts] = useState([]);
    const [saving, setSaving] = useState(false);
    const isEdit = !!review;

    useEffect(() => {
        let cancelled = false;
        loadActiveProducts()
            .then((items) => !cancelled && setProducts(items))
            .catch((err) => !cancelled && showError(err.message || "Failed to load products"));
        return () => { cancelled = true; };
    }, [showError]);

    const setField = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
    const toggleTopic = (topic) => setForm((f) => ({
        ...f,
        topics: f.topics.includes(topic) ? f.topics.filter((t) => t !== topic) : [...f.topics, topic],
    }));

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!form.recommend) return showError("Please say whether the customer would recommend this product");
        if (!isEdit && !form.productId) return showError("Please choose a product");
        const reviewedAt = form.reviewedAt && form.reviewedAt <= todayNy() ? noonNyIso(form.reviewedAt) : null;
        if (!reviewedAt) return showError("Please choose a review date that is not in the future");

        const payload = {
            authorName: form.authorName,
            reviewedAt,
            rating: Number(form.rating),
            recommend: form.recommend === "yes",
            comfort: form.comfort ? Number(form.comfort) : null,
            fit: form.fit || null,
            topics: form.topics,
            title: form.title,
            body: form.body,
        };
        if (!isEdit) payload.productId = form.productId;

        setSaving(true);
        try {
            const res = await fetch(isEdit ? `/api/store/reviews/${review._id}` : "/api/store/reviews", {
                method: isEdit ? "PATCH" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (data.success) onSaved(isEdit ? "Review updated" : "Review added");
            else showError(data.error || "Save failed");
        } catch { showError("Save failed"); } finally { setSaving(false); }
    };

    return (
        <div className="admin-card" style={{ marginBottom: 24 }}>
            <div className="admin-card-header">
                <h3>{isEdit ? "Edit Review" : "Add Review"}</h3>
                <button type="button" className="admin-btn admin-btn-ghost" onClick={onCancel}>
                    <i className="fa-solid fa-xmark"></i> Cancel
                </button>
            </div>
            <div style={{ padding: "20px 24px" }}>
                <form onSubmit={handleSubmit}>
                    <div className="admin-form-group" style={{ maxWidth: 400 }}>
                        <label className="admin-form-label">Product *</label>
                        <select className="admin-form-input" value={form.productId} onChange={setField("productId")} disabled={isEdit} required>
                            <option value="">Select a product…</option>
                            {products.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
                            {isEdit && !products.some((p) => p._id === form.productId) && (
                                <option value={form.productId}>{review.product?.name || "Current product"}</option>
                            )}
                        </select>
                    </div>
                    <div className="admin-form-group" style={{ maxWidth: 400 }}>
                        <label className="admin-form-label">Author name *</label>
                        <input className="admin-form-input" value={form.authorName} onChange={setField("authorName")} maxLength={80} required />
                    </div>
                    <div className="admin-form-group" style={{ maxWidth: 400 }}>
                        <label className="admin-form-label">Date (store time) *</label>
                        <input className="admin-form-input" type="date" value={form.reviewedAt} max={todayNy()} onChange={setField("reviewedAt")} required />
                    </div>
                    <div className="admin-form-group" style={{ maxWidth: 400 }}>
                        <label className="admin-form-label">Stars *</label>
                        <select className="admin-form-input" value={form.rating} onChange={setField("rating")} required>
                            <option value="">Select…</option>
                            {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} star{n > 1 ? "s" : ""}</option>)}
                        </select>
                    </div>
                    <div className="admin-form-group" style={{ maxWidth: 400 }}>
                        <label className="admin-form-label">Would recommend *</label>
                        <select className="admin-form-input" value={form.recommend} onChange={setField("recommend")} required>
                            <option value="">Select…</option>
                            <option value="yes">Yes</option>
                            <option value="no">No</option>
                        </select>
                    </div>
                    <div className="admin-form-group" style={{ maxWidth: 400 }}>
                        <label className="admin-form-label">Comfort</label>
                        <select className="admin-form-input" value={form.comfort} onChange={setField("comfort")}>
                            {COMFORT_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                    </div>
                    <div className="admin-form-group" style={{ maxWidth: 400 }}>
                        <label className="admin-form-label">Fit</label>
                        <select className="admin-form-input" value={form.fit} onChange={setField("fit")}>
                            {FIT_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                    </div>
                    <div className="admin-form-group">
                        <label className="admin-form-label">Topics</label>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                            {REVIEW_TOPICS.map((t) => (
                                <label key={t} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                    <input type="checkbox" checked={form.topics.includes(t)} onChange={() => toggleTopic(t)} />
                                    {t}
                                </label>
                            ))}
                        </div>
                    </div>
                    <div className="admin-form-group" style={{ maxWidth: 600 }}>
                        <label className="admin-form-label">Title</label>
                        <input className="admin-form-input" value={form.title} onChange={setField("title")} maxLength={120} />
                    </div>
                    <div className="admin-form-group" style={{ maxWidth: 600 }}>
                        <label className="admin-form-label">Review *</label>
                        <textarea className="admin-form-input" rows={5} value={form.body} onChange={setField("body")} maxLength={2000} required />
                    </div>
                    <p style={{ fontSize: 13, color: "#5a5f72", marginTop: 16 }}>{FTC_NOTICE}</p>
                    <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                        <button type="submit" className="admin-btn admin-btn-primary" disabled={saving}>
                            {saving ? "Saving..." : isEdit ? "Update Review" : "Add Review"}
                        </button>
                        <button type="button" className="admin-btn admin-btn-ghost" onClick={onCancel}>Cancel</button>
                    </div>
                </form>
            </div>
        </div>
    );
}
