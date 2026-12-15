"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import AdminLayout from "@/components/AdminLayout";
import ConfirmModal from "@/components/ConfirmModal";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/AdminToast";
import { STATUS_LABELS, nextStatuses, adminActions } from "@/lib/store/orderStatus";
import { REASON_LABELS } from "@/lib/store/orderEmails";

const CANCEL_NOTE = "Refund the buyer in PayPal — refunds aren't automatic yet.";
const STOREFRONT_CANCEL_NOTE = "Refund the buyer from the storefront's PayPal account.";
const RESTOCK_NOTE = "Cancelling doesn't restock items or restore coupon uses.";
const ACTION_LABELS = {
    mark_paid: "Mark paid (verified in PayPal)",
    resolve_review: "Resolve review",
    confirm_storefront_payment: "Confirm storefront payment (checked in storefront PayPal)",
};
const ACTION_DONE = {
    mark_paid: "Order marked paid",
    resolve_review: "Review resolved",
    confirm_storefront_payment: "Payment confirmed",
};
const TRACKING_URL_PREFIX = "https://";
const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;
const formatDate = (iso) => (iso ? new Date(iso).toLocaleString() : "—");
const cancelNote = (order) => (order.source === "storefront" ? STOREFRONT_CANCEL_NOTE : CANCEL_NOTE);
const HELD_STOCK_NOTE = "Cancelling gives the held stock back.";
const UNCAPTURED_HOLD_NOTE = "The held stock is returned; the buyer was not charged.";
const isHoldingStock = (order) => order.source === "storefront" && order.status === "pending_payment" && Boolean(order.reservation?.stockHeld);
const isUncapturedStorefrontHold = (order) => order.source === "storefront" && order.status === "pending_payment" && !order.externalPayment?.captureId;
const restockNote = (order) => (isHoldingStock(order) ? HELD_STOCK_NOTE : RESTOCK_NOTE);
/** Notes shown when cancelling: nothing was charged for a pending storefront order with no capture. */
const cancelNotes = (order) => (isUncapturedStorefrontHold(order)
    ? [UNCAPTURED_HOLD_NOTE]
    : [cancelNote(order), restockNote(order)]);

/** ConfirmModal copy for a pending confirmation ({ status: "cancelled" } or { action }). */
function confirmCopy(pending, order) {
    if (pending.status === "cancelled") {
        return {
            title: "Cancel this order?",
            message: `${order.number} will be cancelled. ${cancelNotes(order).join(" ")}`,
            confirmLabel: "Cancel order",
            cancelLabel: "Keep order",
            danger: true,
        };
    }
    if (pending.action === "confirm_storefront_payment") {
        return {
            title: "Confirm this storefront payment?",
            message: `Only do this after checking in the storefront's PayPal account that ${money(order.totals?.total)} for ${order.number} was received. `
                + "FlagMag cannot verify the capture itself, so the order is confirmed on the storefront's word.",
            confirmLabel: "Confirm payment",
            cancelLabel: "Back",
            danger: false,
        };
    }
    if (pending.action === "mark_paid") {
        return {
            title: "Mark this order paid?",
            message: `Only do this after checking in PayPal that ${money(order.totals?.total)} for ${order.number} was received. `
                + "Stock is decremented, the coupon use counted and the buyer emailed.",
            confirmLabel: "Mark paid",
            cancelLabel: "Back",
            danger: false,
        };
    }
    return {
        title: "Resolve the review?",
        message: `This clears the needs-review flag on ${order.number}. Make sure the problem has been handled.`,
        confirmLabel: "Resolve review",
        cancelLabel: "Back",
        danger: false,
    };
}

/** Read-only summary of a storefront (xFlag) order: buyer, PayPal capture, settlement, reservation. */
function StorefrontCard({ order }) {
    const sf = order.storefront || {};
    const customer = order.storefrontCustomer || {};
    const ext = order.externalPayment || {};
    const settlement = order.settlement || {};
    const reservation = order.reservation || {};
    const reservationState = reservation.stockHeld ? "Held" : reservation.releasedAt ? "Released" : "Not held";
    return (
        <div className="admin-card admin-store-text" style={{ marginBottom: 24 }}>
            <div className="admin-card-header"><h3>Storefront</h3></div>
            <div style={{ padding: "20px 24px" }}>
                <h4 className="admin-section-title" style={{ marginTop: 0 }}>Storefront</h4>
                <p>{sf.name || "—"}</p>

                <h4 className="admin-section-title">Storefront customer</h4>
                <p>
                    {customer.name || "—"}<br />
                    {customer.email || "—"}<br />
                    <small>Customer id: {customer.id || "—"}</small>
                </p>

                <h4 className="admin-section-title">Payment</h4>
                <p>
                    <em>Captured by the storefront&apos;s PayPal — payment unverified by FlagMag</em>
                </p>
                <p>
                    External PayPal order id: {ext.paypalOrderId || "—"}<br />
                    Capture id: {ext.captureId || "—"}<br />
                    Captured amount: {money(ext.capturedAmount)} {ext.currency || ""}<br />
                    Capture status: {ext.captureStatus || "—"}<br />
                    Captured at: {formatDate(ext.capturedAt)}
                </p>

                <h4 className="admin-section-title">Settlement</h4>
                <p>
                    Status: {settlement.status || "none"}<br />
                    Amount owed: {money(settlement.amountOwed)}<br />
                    Commission: {settlement.commissionPercent ?? 0}%<br />
                    Reference: {settlement.reference || "—"}<br />
                    Settled: {formatDate(settlement.settledAt)}
                </p>

                <h4 className="admin-section-title">Reservation</h4>
                <p>
                    Stock: {reservationState}<br />
                    Expires: {formatDate(reservation.expiresAt)}<br />
                    Released: {formatDate(reservation.releasedAt)}<br />
                    Release reason: {reservation.releaseReason || "—"}
                </p>
            </div>
        </div>
    );
}

/** Tracking form for an order. Remounted per order via `key`, so its fields start from the saved values. */
function TrackingForm({ orderId, tracking, onSaved }) {
    const { showSuccess, showError } = useToast();
    const [carrier, setCarrier] = useState(tracking?.carrier || "");
    const [number, setNumber] = useState(tracking?.number || "");
    const [url, setUrl] = useState(tracking?.url || "");
    const [saving, setSaving] = useState(false);
    const currentTracking = [tracking?.carrier, tracking?.number, tracking?.url].filter(Boolean).join(" · ") || "None";

    const save = async (e) => {
        e.preventDefault();
        const trimmedUrl = url.trim();
        if (trimmedUrl && !trimmedUrl.startsWith(TRACKING_URL_PREFIX)) {
            showError("Tracking link must start with https://");
            return;
        }
        setSaving(true);
        try {
            const res = await fetch(`/api/store/orders/${orderId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    tracking: { carrier: carrier.trim(), number: number.trim(), url: trimmedUrl },
                }),
            });
            const data = await res.json();
            if (data.success) {
                onSaved(data.data);
                showSuccess("Tracking saved");
            } else {
                showError(data.error || "Update failed");
            }
        } catch { showError("Update failed"); } finally { setSaving(false); }
    };

    return (
        <div className="admin-card admin-store-text" style={{ marginBottom: 24 }}>
            <div className="admin-card-header"><h3>Tracking</h3></div>
            <form onSubmit={save} style={{ padding: "20px 24px" }}>
                <p>Current: {currentTracking}</p>
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                    <div className="admin-form-group" style={{ width: 200 }}>
                        <label className="admin-form-label" htmlFor="tracking-carrier">Carrier</label>
                        <input id="tracking-carrier" className="admin-form-input" value={carrier} maxLength={50} onChange={(e) => setCarrier(e.target.value)} />
                    </div>
                    <div className="admin-form-group" style={{ width: 260 }}>
                        <label className="admin-form-label" htmlFor="tracking-number">Tracking number</label>
                        <input id="tracking-number" className="admin-form-input" value={number} maxLength={100} onChange={(e) => setNumber(e.target.value)} />
                    </div>
                    <div className="admin-form-group" style={{ width: 360 }}>
                        <label className="admin-form-label" htmlFor="tracking-url">Tracking link (https)</label>
                        <input id="tracking-url" className="admin-form-input" type="url" value={url} maxLength={500} placeholder="https://" onChange={(e) => setUrl(e.target.value)} />
                    </div>
                </div>
                <button type="submit" className="admin-btn admin-btn-primary" disabled={saving}>
                    {saving ? "Saving..." : "Save tracking"}
                </button>
            </form>
        </div>
    );
}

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
    const [confirming, setConfirming] = useState(null); // { status } | { action } awaiting the ConfirmModal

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

    // body is { status } or { action }; the note goes with either.
    const patchOrder = async (body, successMessage) => {
        setMoving(true);
        try {
            const res = await fetch(`/api/store/orders/${id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...body, note }),
            });
            const data = await res.json();
            if (data.success) {
                setOrder(data.data);
                setNote("");
                showSuccess(successMessage);
            } else {
                showError(data.error || "Update failed");
            }
        } catch { showError("Update failed"); } finally { setMoving(false); }
    };
    const moveTo = (status) => patchOrder({ status }, `Order marked ${STATUS_LABELS[status] || status}`);
    const runAction = (action) => patchOrder({ action }, ACTION_DONE[action]);
    const confirmPending = () => {
        const pending = confirming;
        setConfirming(null);
        if (pending.status) moveTo(pending.status);
        else runAction(pending.action);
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
    const actions = adminActions(order);
    const reasons = order.needsReview?.flag ? order.needsReview.reasons || [] : [];
    const t = order.totals || {};

    return (
        <AdminLayout title={`Order ${order.number}`}>
            <p><Link href="/admin/store/orders"><i className="fa-solid fa-arrow-left"></i> All orders</Link></p>

            <div className="admin-card admin-store-text" style={{ marginBottom: 24 }}>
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

                    <h4 className="admin-section-title">Buyer</h4>
                    <p>{order.contact?.name}<br />{order.contact?.email}<br />{order.contact?.phone}</p>

                    <h4 className="admin-section-title">{order.fulfillment?.type === "pickup" ? "Pickup" : "Ship to"} ({order.fulfillment?.methodName})</h4>
                    <Destination fulfillment={order.fulfillment} />

                    <h4 className="admin-section-title">Items</h4>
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

                    <h4 className="admin-section-title">Totals</h4>
                    <p>
                        Subtotal {money(t.subtotal)}<br />
                        {order.coupon && <>Coupon {order.coupon.code}: -{money(t.discount)}<br /></>}
                        {order.giftWrap?.selected && <>Gift wrap {money(t.giftWrap)}<br /></>}
                        Shipping {money(t.shipping)}<br />
                        Tax ({t.taxRate}%) {money(t.tax)}<br />
                        <strong>Total {money(t.total)}</strong>
                    </p>
                    <p>Gift wrap: {order.giftWrap?.selected ? "Yes" : "No"}</p>

                    <h4 className="admin-section-title">PayPal</h4>
                    <p>Order id: {order.paypal?.orderId || "—"}<br />Capture id: {order.paypal?.captureId || "—"}</p>
                </div>
            </div>

            {order.source === "storefront" && <StorefrontCard order={order} />}

            {(next.length > 0 || actions.length > 0) && (
                <div className="admin-card admin-store-text" style={{ marginBottom: 24 }}>
                    <div className="admin-card-header"><h3>Move order</h3></div>
                    <div style={{ padding: "20px 24px" }}>
                        <div className="admin-form-group" style={{ maxWidth: 400 }}>
                            <label className="admin-form-label">Note (optional)</label>
                            <input className="admin-form-input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            {actions.map((a) => (
                                <button
                                    key={a}
                                    className={`admin-btn ${a === "mark_paid" ? "admin-btn-primary" : "admin-btn-ghost"}`}
                                    disabled={moving}
                                    onClick={() => setConfirming({ action: a })}
                                >
                                    {ACTION_LABELS[a]}
                                </button>
                            ))}
                            {next.map((s) => (
                                <button
                                    key={s}
                                    className={`admin-btn ${s === "cancelled" ? "admin-btn-danger" : "admin-btn-primary"}`}
                                    disabled={moving}
                                    onClick={() => (s === "cancelled" ? setConfirming({ status: s }) : moveTo(s))}
                                >
                                    {s === "cancelled" ? "Cancel order" : `Mark ${STATUS_LABELS[s]}`}
                                </button>
                            ))}
                        </div>
                        {next.includes("cancelled") && (
                            <p style={{ marginTop: 12 }}>
                                {cancelNotes(order).map((note) => <span key={note}><em>{note}</em><br /></span>)}
                            </p>
                        )}
                    </div>
                </div>
            )}

            <ConfirmModal
                open={Boolean(confirming)}
                {...(confirming ? confirmCopy(confirming, order) : {})}
                onConfirm={confirmPending}
                onCancel={() => setConfirming(null)}
            />

            <TrackingForm key={order._id} orderId={order._id} tracking={order.fulfillment?.tracking} onSaved={setOrder} />

            <div className="admin-card admin-store-text">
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
