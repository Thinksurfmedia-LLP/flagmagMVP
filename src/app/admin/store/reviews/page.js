"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import AdminLayout from "@/components/AdminLayout";
import ConfirmModal from "@/components/ConfirmModal";
import AdminReviewForm from "@/components/store/admin/AdminReviewForm";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/AdminToast";
import { nyDateOf } from "@/lib/store/storeDates";

const TABS = [["pending", "Pending"], ["approved", "Approved"], ["hidden", "Hidden"]];
const HEX_ID_RE = /^[a-f0-9]{24}$/i;
const EXCERPT_LENGTH = 140;
// The active tab is red, so its count badge flips to white to stay readable.
const BADGE = { background: "#dc2626", color: "#fff" };
const BADGE_ON_ACTIVE = { background: "#fff", color: "#dc2626" };

const excerpt = (text) => (text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH).trimEnd()}…` : text);
const stars = (n) => "★".repeat(n) + "☆".repeat(5 - n);

function StoreReviewsContent() {
    const { user } = useAuth();
    const { showSuccess, showError } = useToast();
    const addParam = useSearchParams().get("add");
    const addProductId = addParam && HEX_ID_RE.test(addParam) ? addParam : "";
    const isAdmin = user?.role === "admin";

    const [tab, setTab] = useState("pending");
    const [page, setPage] = useState(1);
    const [reviews, setReviews] = useState([]);
    const [meta, setMeta] = useState({ total: 0, pageCount: 1 });
    const [pendingCount, setPendingCount] = useState(0);
    const [loading, setLoading] = useState(true);

    const [showForm, setShowForm] = useState(!!addProductId);
    const [editTarget, setEditTarget] = useState(null);
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [deleting, setDeleting] = useState(false);

    const fetchPendingCount = useCallback(async () => {
        try {
            const res = await fetch("/api/store/reviews?status=pending");
            const data = await res.json();
            if (data.success) setPendingCount(data.meta?.total || 0);
        } catch { /* badge only; the list shows real errors */ }
    }, []);

    const fetchReviews = useCallback(async () => {
        try {
            setLoading(true);
            const res = await fetch(`/api/store/reviews?status=${tab}&page=${page}`);
            const data = await res.json();
            if (data.success) {
                setReviews(data.data || []);
                setMeta({ total: data.meta?.total || 0, pageCount: data.meta?.pageCount || 1 });
                if (tab === "pending") setPendingCount(data.meta?.total || 0);
            } else showError(data.error || "Failed to load reviews");
        } catch { showError("Failed to load reviews"); } finally { setLoading(false); }
    }, [tab, page, showError]);

    useEffect(() => { if (isAdmin) fetchReviews(); }, [isAdmin, fetchReviews]);
    // The Pending tab's own list request already reports the pending total.
    useEffect(() => { if (isAdmin && tab !== "pending") fetchPendingCount(); }, [isAdmin, tab, fetchPendingCount]);

    const refresh = () => { fetchReviews(); if (tab !== "pending") fetchPendingCount(); };
    const selectTab = (key) => { setTab(key); setPage(1); };

    const setStatus = async (review, status) => {
        try {
            const res = await fetch(`/api/store/reviews/${review._id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status }),
            });
            const data = await res.json();
            if (data.success) {
                showSuccess(status === "approved" ? "Review approved" : "Review hidden");
                refresh();
            } else showError(data.error || "Update failed");
        } catch { showError("Update failed"); }
    };

    const handleDelete = async () => {
        if (!deleteTarget) return;
        setDeleting(true);
        try {
            const res = await fetch(`/api/store/reviews/${deleteTarget._id}`, { method: "DELETE" });
            const data = await res.json();
            if (data.success) {
                showSuccess("Review deleted");
                refresh();
            } else showError(data.error || "Delete failed");
        } catch { showError("Delete failed"); } finally {
            setDeleting(false);
            setDeleteTarget(null);
        }
    };

    const closeForm = () => { setShowForm(false); setEditTarget(null); };
    const handleSaved = (message) => { showSuccess(message); closeForm(); refresh(); };
    const openAdd = () => { setEditTarget(null); setShowForm(true); };
    const openEdit = (review) => { setEditTarget(review); setShowForm(true); };

    if (!isAdmin) {
        return (
            <AdminLayout title="Store Reviews">
                <div className="admin-empty">
                    <i className="fa-solid fa-lock"></i>
                    <p>You don&apos;t have permission to manage store reviews.</p>
                </div>
            </AdminLayout>
        );
    }

    return (
        <AdminLayout title="Store Reviews">
            {showForm && (
                <AdminReviewForm
                    key={editTarget?._id || "new"}
                    review={editTarget}
                    productId={addProductId || ""}
                    onSaved={handleSaved}
                    onCancel={closeForm}
                    showError={showError}
                />
            )}

            <div className="admin-card">
                <div className="admin-card-header">
                    <div style={{ display: "flex", gap: 8 }}>
                        {TABS.map(([key, label]) => (
                            <button
                                key={key}
                                type="button"
                                className={`admin-btn ${tab === key ? "admin-btn-primary" : "admin-btn-ghost"}`}
                                onClick={() => selectTab(key)}
                            >
                                {label}
                                {key === "pending" && pendingCount > 0 && (
                                    <span style={{ marginLeft: 6, padding: "0 7px", borderRadius: 10, fontSize: 12, ...(tab === key ? BADGE_ON_ACTIVE : BADGE) }}>
                                        {pendingCount}
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>
                    {!showForm && (
                        <button className="admin-btn admin-btn-primary" onClick={openAdd}>
                            <i className="fa-solid fa-plus"></i> Add Review
                        </button>
                    )}
                </div>

                {loading ? (
                    <div className="admin-loading"><div className="admin-spinner"></div>Loading reviews...</div>
                ) : reviews.length === 0 ? (
                    <div className="admin-empty">
                        <i className="fa-solid fa-star"></i>
                        <p>No {tab} reviews.</p>
                    </div>
                ) : (
                    <div style={{ overflowX: "auto" }}>
                        <table className="admin-table">
                            <thead>
                                <tr>
                                    <th>Product</th>
                                    <th>Author</th>
                                    <th>Source</th>
                                    <th>Stars</th>
                                    <th>Review</th>
                                    <th>Date</th>
                                    <th style={{ width: 220 }}>Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {reviews.map((review) => (
                                    <tr key={review._id}>
                                        <td>
                                            {review.product?.slug ? (
                                                <Link href={`/store/${review.product.slug}`} target="_blank">{review.product.name}</Link>
                                            ) : "Deleted product"}
                                        </td>
                                        <td>{review.authorName}</td>
                                        <td>{review.source === "admin" ? "Admin" : "Buyer"}</td>
                                        <td title={`${review.rating} of 5`} style={{ whiteSpace: "nowrap" }}>{stars(review.rating)}</td>
                                        <td style={{ maxWidth: 320 }}>
                                            {review.title && <strong>{review.title}<br /></strong>}
                                            {excerpt(review.body)}
                                        </td>
                                        <td style={{ whiteSpace: "nowrap" }}>{nyDateOf(review.reviewedAt)}</td>
                                        <td>
                                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                                {review.status !== "approved" && (
                                                    <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => setStatus(review, "approved")}>Approve</button>
                                                )}
                                                {review.status !== "hidden" && (
                                                    <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => setStatus(review, "hidden")}>Hide</button>
                                                )}
                                                {review.source === "admin" && (
                                                    <button className="admin-btn admin-btn-ghost admin-btn-sm" onClick={() => openEdit(review)}>Edit</button>
                                                )}
                                                <button className="admin-btn admin-btn-danger admin-btn-sm" onClick={() => setDeleteTarget(review)}>Delete</button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}

                {meta.pageCount > 1 && (
                    <div style={{ display: "flex", gap: 8, justifyContent: "center", padding: 16, alignItems: "center" }}>
                        <button className="admin-btn admin-btn-ghost admin-btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
                        <span>Page {page} of {meta.pageCount}</span>
                        <button className="admin-btn admin-btn-ghost admin-btn-sm" disabled={page >= meta.pageCount} onClick={() => setPage((p) => p + 1)}>Next</button>
                    </div>
                )}
            </div>

            <ConfirmModal
                open={!!deleteTarget}
                title="Delete review?"
                message="Delete this review permanently? Deleting a buyer's review lets them write a new one; hiding doesn't."
                confirming={deleting}
                onConfirm={handleDelete}
                onCancel={() => !deleting && setDeleteTarget(null)}
            />
        </AdminLayout>
    );
}

export default function StoreReviewsPage() {
    return (
        <Suspense fallback={null}>
            <StoreReviewsContent />
        </Suspense>
    );
}
