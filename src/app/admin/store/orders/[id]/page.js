"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import AdminLayout from "@/components/AdminLayout";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/AdminToast";
import { STATUS_LABELS, nextStatuses } from "@/lib/store/orderStatus";
import { REASON_LABELS } from "@/lib/store/orderEmails";

const CANCEL_NOTE = "Refund the buyer in PayPal — refunds aren't automatic yet.";
const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;
const formatDate = (iso) => (iso ? new Date(iso).toLocaleString() : "—");

function Destination({ fulfillment }) {
    const f = fulfillment || {};
    if (f.type === "pickup" && f.pickup) return <p>Pickup in {f.pickup.city}, {f.pickup.state}</p>;
    const a = f.address;
    if (!a) return <p>—</p>;
    return (
        <p>
            {a.fullAddress && <>{a.fullAddress}<br /></>}
            {[a.houseNo, a.street].filter(Boolean).join(" ")}<br />
            {a.city}, {a.state} {a.zip}<br />
            {a.country}
        </p>
    );
}

export default function StoreOrderDetailPage() {
    const { id } = useParams();
    const { user } = useAuth();
    const { showSuccess, showError } = useToast();

    const [order, setOrder] = useState(null);
    const [loading, setLoading] = useState(true);
    const [note, setNote] = useState("");
    const [moving, setMoving] = useState(false);

    const isAdmin = user?.role === "admin";

    const fetchOrder = useCallback(async () => {
        try {
            setLoading(true);
            const res = await fetch(`/api/store/orders/${id}`);
            const data = await res.json();
            if (data.success) setOrder(data.data);
            else showError(data.error || "Failed to load order");
        } catch { showError("Failed to load order"); } finally { setLoading(false); }
    }, [id, showError]);

    useEffect(() => { fetchOrder(); }, [fetchOrder]);

    const moveTo = async (status) => {
        setMoving(true);
        try {
            const res = await fetch(`/api/store/orders/${id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status, note }),
            });
            const data = await res.json();
            if (data.success) {
                setOrder(data.data);
                setNote("");
                showSuccess(`Order marked ${STATUS_LABELS[status] || status}`);
            } else {
                showError(data.error || "Update failed");
            }
        } catch { showError("Update failed"); } finally { setMoving(false); }
    };

    if (!isAdmin) {
        return (
            <AdminLayout title="Store Order">
                <div className="admin-empty">
                    <i className="fa-solid fa-lock"></i>
                    <p>You don&apos;t have permission to manage store orders.</p>
                </div>
            </AdminLayout>
        );
    }

    if (loading) {
        return <AdminLayout title="Store Order"><div className="admin-loading"><div className="admin-spinner"></div>Loading order...</div></AdminLayout>;
    }
    if (!order) {
        return (
            <AdminLayout title="Store Order">
                <div className="admin-empty"><p>Order not found.</p><Link href="/admin/store/orders">Back to orders</Link></div>
            </AdminLayout>
        );
    }

    const next = nextStatuses(order);
    const reasons = order.needsReview?.flag ? order.needsReview.reasons || [] : [];
    const t = order.totals || {};

    return (
        <AdminLayout title={`Order ${order.number}`}>
            <p><Link href="/admin/store/orders"><i className="fa-solid fa-arrow-left"></i> All orders</Link></p>

            <div className="admin-card" style={{ marginBottom: 24 }}>
                <div className="admin-card-header">
                    <h3>{order.number} — {STATUS_LABELS[order.status] || order.status}</h3>
                </div>
                <div style={{ padding: "20px 24px" }}>
                    <p>Placed {formatDate(order.createdAt)} · Paid {formatDate(order.paidAt)}</p>

                    {reasons.length > 0 && (
                        <div style={{ border: "1px solid #d62828", borderRadius: 6, padding: 12, margin: "12px 0" }}>
                            <span className="admin-badge" style={{ background: "#d62828", color: "#fff" }}>Needs review</span>
                            <ul style={{ margin: "8px 0 0 18px" }}>
                                {reasons.map((r) => <li key={r}>{REASON_LABELS[r] || r}</li>)}
                            </ul>
                        </div>
                    )}

                    <h4>Buyer</h4>
                    <p>{order.contact?.name}<br />{order.contact?.email}<br />{order.contact?.phone}</p>

                    <h4>{order.fulfillment?.type === "pickup" ? "Pickup" : "Ship to"} ({order.fulfillment?.methodName})</h4>
                    <Destination fulfillment={order.fulfillment} />

                    <h4>Items</h4>
                    <div style={{ overflowX: "auto" }}>
                        <table className="admin-table">
                            <thead><tr><th>Item</th><th>SKU</th><th>Qty</th><th>Price</th><th>Line total</th></tr></thead>
                            <tbody>
                                {(order.items || []).map((line, i) => (
                                    <tr key={`${line.variantId}-${i}`}>
                                        <td>
                                            {line.name}
                                            {(line.color || line.size) && <small> ({[line.color, line.size].filter(Boolean).join(" / ")})</small>}
                                            {line.backorderedQty > 0 && <><br /><em>{line.backorderedQty} on back-order</em></>}
                                        </td>
                                        <td>{line.sku || "—"}</td>
                                        <td>{line.qty}</td>
                                        <td>{money(line.unitPrice)}</td>
                                        <td>{money(line.unitPrice * line.qty)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <h4>Totals</h4>
                    <p>
                        Subtotal {money(t.subtotal)}<br />
                        {order.coupon && <>Coupon {order.coupon.code}: -{money(t.discount)}<br /></>}
                        {order.giftWrap?.selected && <>Gift wrap {money(t.giftWrap)}<br /></>}
                        Shipping {money(t.shipping)}<br />
                        Tax ({t.taxRate}%) {money(t.tax)}<br />
                        <strong>Total {money(t.total)}</strong>
                    </p>
                    <p>Gift wrap: {order.giftWrap?.selected ? "Yes" : "No"}</p>

                    <h4>PayPal</h4>
                    <p>Order id: {order.paypal?.orderId || "—"}<br />Capture id: {order.paypal?.captureId || "—"}</p>
                </div>
            </div>

            {next.length > 0 && (
                <div className="admin-card" style={{ marginBottom: 24 }}>
                    <div className="admin-card-header"><h3>Move order</h3></div>
                    <div style={{ padding: "20px 24px" }}>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label className="admin-form-label">Note (optional)</label>
                            <input className="admin-form-input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            {next.map((s) => (
                                <button
                                    key={s}
                                    className={`admin-btn ${s === "cancelled" ? "admin-btn-danger" : "admin-btn-primary"}`}
                                    disabled={moving}
                                    onClick={() => moveTo(s)}
                                >
                                    {s === "cancelled" ? "Cancel order" : `Mark ${STATUS_LABELS[s]}`}
                                </button>
                            ))}
                        </div>
                        {next.includes("cancelled") && <p style={{ marginTop: 12 }}><em>{CANCEL_NOTE}</em></p>}
                    </div>
                </div>
            )}

            <div className="admin-card">
                <div className="admin-card-header"><h3>History</h3></div>
                <ul style={{ padding: "16px 24px 16px 40px" }}>
                    {(order.history || []).map((h, i) => (
                        <li key={i}>
                            <strong>{STATUS_LABELS[h.status] || h.status}</strong> — {formatDate(h.at)}{h.note ? ` — ${h.note}` : ""}
                        </li>
                    ))}
                </ul>
            </div>
        </AdminLayout>
    );
}
