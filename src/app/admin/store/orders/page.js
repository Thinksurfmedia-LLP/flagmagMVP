"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import AdminLayout from "@/components/AdminLayout";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/AdminToast";
import { ORDER_STATUSES, STATUS_LABELS } from "@/lib/store/orderStatus";
import { REASON_LABELS } from "@/lib/store/orderEmails";

const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;
const formatDate = (iso) => (iso ? new Date(iso).toLocaleString() : "—");
const itemCount = (order) => (order.items || []).reduce((sum, line) => sum + (line.qty || 0), 0);
const reasonTitle = (order) => (order.needsReview?.reasons || []).map((r) => REASON_LABELS[r] || r).join("\n");

export default function StoreOrdersPage() {
    const { user } = useAuth();
    const { showError } = useToast();

    const [orders, setOrders] = useState([]);
    const [meta, setMeta] = useState({ total: 0, page: 1, pageCount: 1 });
    const [loading, setLoading] = useState(true);
    const [status, setStatus] = useState("");
    const [source, setSource] = useState("");
    const [search, setSearch] = useState("");
    const [q, setQ] = useState("");
    const [page, setPage] = useState(1);

    const isAdmin = user?.role === "admin";

    const fetchOrders = useCallback(async () => {
        try {
            setLoading(true);
            const params = new URLSearchParams({ page: String(page) });
            if (status) params.set("status", status);
            if (source) params.set("source", source);
            if (q) params.set("q", q);
            const res = await fetch(`/api/store/orders?${params}`);
            const data = await res.json();
            if (data.success) {
                setOrders(data.data || []);
                setMeta(data.meta || { total: 0, page: 1, pageCount: 1 });
            } else {
                showError(data.error || "Failed to load orders");
            }
        } catch { showError("Failed to load orders"); } finally { setLoading(false); }
    }, [page, status, source, q, showError]);

    useEffect(() => { fetchOrders(); }, [fetchOrders]);

    const applySearch = (e) => {
        e.preventDefault();
        setPage(1);
        setQ(search.trim());
    };

    const changeStatus = (e) => {
        setPage(1);
        setStatus(e.target.value);
    };

    const changeSource = (e) => {
        setPage(1);
        setSource(e.target.value);
    };

    if (!isAdmin) {
        return (
            <AdminLayout title="Store Orders">
                <div className="admin-empty">
                    <i className="fa-solid fa-lock"></i>
                    <p>You don&apos;t have permission to manage store orders.</p>
                </div>
            </AdminLayout>
        );
    }

    return (
        <AdminLayout title="Store Orders">
            <div className="admin-card">
                <div className="admin-card-header">
                    <h3>Orders ({meta.total})</h3>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <select className="admin-form-input" value={status} onChange={changeStatus} aria-label="Filter by status">
                            <option value="">All (except unpaid)</option>
                            <option value="needs_review">Needs review</option>
                            {ORDER_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                        </select>
                        <select className="admin-form-input" value={source} onChange={changeSource} aria-label="Filter by source">
                            <option value="">All sources</option>
                            <option value="flagmag">FlagMag</option>
                            <option value="storefront">Storefronts</option>
                        </select>
                        <form onSubmit={applySearch} style={{ display: "flex", gap: 8 }}>
                            <input
                                className="admin-form-input"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                placeholder="Order # or buyer email"
                                aria-label="Search orders"
                            />
                            <button type="submit" className="admin-btn admin-btn-primary">Search</button>
                        </form>
                    </div>
                </div>

                {loading ? (
                    <div className="admin-loading"><div className="admin-spinner"></div>Loading orders...</div>
                ) : orders.length === 0 ? (
                    <div className="admin-empty">
                        <i className="fa-solid fa-receipt"></i>
                        <p>No orders found.</p>
                    </div>
                ) : (
                    <div style={{ overflowX: "auto" }}>
                        <table className="admin-table">
                            <thead>
                                <tr>
                                    <th>Order</th>
                                    <th>Date</th>
                                    <th>Buyer</th>
                                    <th>Items</th>
                                    <th>Total</th>
                                    <th>Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {orders.map((order) => (
                                    <tr key={order._id}>
                                        <td style={{ fontWeight: 600 }}>
                                            <Link href={`/admin/store/orders/${order._id}`}>{order.number}</Link>
                                            {order.source === "storefront" && (
                                                <><br /><small className="admin-badge" style={{ marginTop: 4 }}>via {order.storefront?.name || "storefront"}</small></>
                                            )}
                                        </td>
                                        <td>{formatDate(order.createdAt)}</td>
                                        <td>{order.contact?.name || "—"}<br /><small>{order.contact?.email}</small></td>
                                        <td>{itemCount(order)}</td>
                                        <td>{money(order.totals?.total)}</td>
                                        <td>
                                            {STATUS_LABELS[order.status] || order.status}
                                            {order.needsReview?.flag && (
                                                <span className="admin-badge" title={reasonTitle(order)} style={{ marginLeft: 8, background: "#d62828", color: "#fff" }}>Needs review</span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}

                {meta.pageCount > 1 && (
                    <div style={{ display: "flex", gap: 8, justifyContent: "center", padding: 16, alignItems: "center" }}>
                        <button className="admin-btn admin-btn-ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                        <span>Page {meta.page} of {meta.pageCount}</span>
                        <button className="admin-btn admin-btn-ghost" disabled={page >= meta.pageCount} onClick={() => setPage(page + 1)}>Next</button>
                    </div>
                )}
            </div>
        </AdminLayout>
    );
}
