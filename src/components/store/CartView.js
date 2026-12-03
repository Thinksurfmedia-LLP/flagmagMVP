"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatPrice } from "@/lib/store/pricing";
import { readCart, writeCart, setQty, removeLine, setCoupon, lineCount, CHANGE_EVENT, MAX_QTY } from "@/lib/store/cart";
import { addItem, hasItem, readWishlist, writeWishlist } from "@/lib/store/wishlist";

const REQUOTE_DELAY_MS = 300;
const FALLBACK_IMAGE = "/assets/images/product1.jpg";
const ERROR_STYLE = { color: "#d62828", fontSize: 13, margin: "6px 0 0" };
const NOTE_STYLE = { fontSize: 13, margin: "6px 0 0" };
const SAVE_FAILED = "Couldn't save this item for later";
const CELL_STYLE = { borderBottom: 0, paddingTop: 0 };

function activateOnKey(e, action) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    action();
}

function QtyInput({ qty, onCommit }) {
    const [draft, setDraft] = useState(String(qty));
    const [seenQty, setSeenQty] = useState(qty);
    if (seenQty !== qty) {
        setSeenQty(qty);
        setDraft(String(qty));
    }
    const commit = (value) => {
        const next = Math.min(Math.max(parseInt(value, 10) || 1, 1), MAX_QTY);
        setDraft(String(next));
        if (next !== qty) onCommit(next);
    };
    return (
        <div className="number-spinner qty">
            <span className="ns-btn">
                <a role="button" tabIndex={0} aria-label="Decrease quantity" onClick={() => commit(qty - 1)} onKeyDown={(e) => activateOnKey(e, () => commit(qty - 1))}><i className="fa-solid fa-minus"></i></a>
            </span>
            <input
                type="text"
                className="pl-ns-value"
                inputMode="numeric"
                maxLength={2}
                value={draft}
                aria-label="Quantity"
                onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
                onBlur={() => commit(draft)}
                onKeyDown={(e) => e.key === "Enter" && commit(draft)}
            />
            <span className="ns-btn">
                <a role="button" tabIndex={0} aria-label="Increase quantity" onClick={() => commit(qty + 1)} onKeyDown={(e) => activateOnKey(e, () => commit(qty + 1))}><i className="fa-solid fa-plus"></i></a>
            </span>
        </div>
    );
}

function CartRow({ item, line, saveError, onQty, onRemove, onSaveForLater }) {
    const id = `later-${item.variantId}`;
    const canSave = Boolean(line && line.slug);
    const errorText = (line && line.error) || saveError || "";
    const backorder = line && !line.error && line.backorderQty > 0;
    return (
        <>
            <tr>
                <td>
                    <div className="image-area">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={(line && line.image) || FALLBACK_IMAGE} alt={(line && line.name) || ""} />
                    </div>
                    <div className="cnt-area">
                        <h4>{line ? line.name || "Unavailable item" : "Loading…"}</h4>
                        <h6>{line ? line.subtitle : ""}</h6>
                        <div className="form-check">
                            <input type="checkbox" name="later" id={id} checked={false} disabled={!canSave} onChange={() => onSaveForLater(line)} />
                            <label htmlFor={id} className="ship">
                                <i className="fa-solid fa-heart"></i>
                                <span>Save For Later</span>
                            </label>
                        </div>
                    </div>
                </td>
                <td>{line ? line.color : ""}</td>
                <td>{line ? line.size : ""}</td>
                <td><QtyInput qty={item.qty} onCommit={(q) => onQty(item.variantId, q)} /></td>
                <td>{line && !line.error ? formatPrice(line.unitPrice * item.qty) : ""}</td>
                <td className="trash">
                    <a href="#" aria-label="Remove item" onClick={(e) => { e.preventDefault(); onRemove(item.variantId); }}><i className="fa-solid fa-trash"></i></a>
                </td>
            </tr>
            {(errorText || backorder) && (
                <tr>
                    <td colSpan={6} style={CELL_STYLE}>
                        {errorText && <p role="alert" style={ERROR_STYLE}>{errorText}</p>}
                        {backorder && <p style={NOTE_STYLE}>Back-order — ships when restocked</p>}
                    </td>
                </tr>
            )}
        </>
    );
}

function EmptyCart() {
    return (
        <section className="cart-section section-padding">
            <div className="container">
                <div className="cart-item-area text-center">
                    <h2>Your cart is empty</h2>
                    <Link href="/store" className="btn btn-primary">Continue shopping</Link>
                </div>
            </div>
        </section>
    );
}

export default function CartView() {
    const [cart, setCart] = useState(null);
    const [quote, setQuote] = useState(null);
    const [quoteFailed, setQuoteFailed] = useState(false);
    const [couponInput, setCouponInput] = useState("");
    const [couponRejected, setCouponRejected] = useState("");
    const [saveFailedFor, setSaveFailedFor] = useState("");
    const couponSeeded = useRef(false);

    useEffect(() => {
        const sync = () => setCart(readCart());
        sync();
        window.addEventListener(CHANGE_EVENT, sync);
        window.addEventListener("storage", sync);
        return () => {
            window.removeEventListener(CHANGE_EVENT, sync);
            window.removeEventListener("storage", sync);
        };
    }, []);

    useEffect(() => {
        if (cart && !couponSeeded.current) {
            couponSeeded.current = true;
            setCouponInput(cart.couponCode);
        }
    }, [cart]);

    const quoteKey = cart ? JSON.stringify([cart.items, cart.couponCode]) : null;
    useEffect(() => {
        if (!quoteKey) return undefined;
        const [items, couponCode] = JSON.parse(quoteKey);
        if (items.length === 0) {
            setQuote(null);
            return undefined;
        }
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const res = await fetch("/api/store/cart/quote", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ items, couponCode }),
                    signal: controller.signal,
                });
                const json = await res.json();
                if (!res.ok || !json.success) throw new Error(json.error || "Quote failed");
                setQuote({ data: json.data, key: quoteKey });
                const rejected = json.data.coupon;
                if (rejected && !rejected.ok) {
                    setCouponRejected(rejected.message);
                    if (readCart().couponCode === rejected.code) writeCart(setCoupon(readCart(), ""));
                }
                setQuoteFailed(false);
            } catch (err) {
                if (err.name !== "AbortError") setQuoteFailed(true);
            }
        }, REQUOTE_DELAY_MS);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [quoteKey]);

    if (!cart) return <section className="cart-section section-padding"><div className="container" /></section>;
    if (cart.items.length === 0) return <EmptyCart />;

    const quoteData = quote ? quote.data : null;
    const lineFor = (variantId) => (quoteData ? quoteData.lines.find((l) => l.variantId === variantId) : undefined);
    const onQty = (variantId, qty) => writeCart(setQty(readCart(), variantId, qty));
    const onRemove = (variantId) => writeCart(removeLine(readCart(), variantId));
    const onSaveForLater = (line) => {
        writeWishlist(addItem(readWishlist(), { slug: line.slug, size: line.size, color: line.color }));
        if (!hasItem(readWishlist(), line.slug)) {
            setSaveFailedFor(line.variantId);
            return;
        }
        setSaveFailedFor("");
        onRemove(line.variantId);
    };
    const applyCoupon = () => {
        setCouponRejected("");
        writeCart(setCoupon(readCart(), couponInput));
    };

    const totals = quoteData ? quoteData.totals : null;
    const grossTotal = totals ? totals.subtotal - totals.discount : 0;
    const coupon = quoteData ? quoteData.coupon : null;
    const isPending = !quote || quote.key !== quoteKey;
    const canCheckout = Boolean(quoteData) && !quoteData.hasErrors && !quoteFailed && !isPending;
    const count = lineCount(cart);

    return (
        <section className="cart-section section-padding">
            <div className="container">
                <div className="row">
                    <div className="col-xl-8 col-xxl-8">
                        <div className="cart-item-area">
                            <h2>Shopping cart items <span>({count} {count === 1 ? "Item" : "Items"})</span></h2>
                            {quoteFailed && <p role="alert" style={ERROR_STYLE}>We could not refresh your cart. Please try again.</p>}
                            <table className="table">
                                <thead>
                                    <tr>
                                        <th>Product Name</th>
                                        <th>color</th>
                                        <th>Size</th>
                                        <th>Quantity</th>
                                        <th>Price</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {cart.items.map((item) => (
                                        <CartRow
                                            key={item.variantId}
                                            item={item}
                                            line={lineFor(item.variantId)}
                                            saveError={saveFailedFor === item.variantId ? SAVE_FAILED : ""}
                                            onQty={onQty}
                                            onRemove={onRemove}
                                            onSaveForLater={onSaveForLater}
                                        />
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                    <div className="col-xl-4 col-xxl-4">
                        <div className="order-summary">
                            <h4>Order Summary</h4>
                            <ul>
                                <li><span>Subtotal</span><span>{totals ? formatPrice(totals.subtotal) : "—"}</span></li>
                                {totals && totals.discount > 0 && (
                                    <li><span>Discount{coupon ? ` (${coupon.code})` : ""}</span><span>-{formatPrice(totals.discount)}</span></li>
                                )}
                                <li><span>Shipping</span><span>Calculated at checkout</span></li>
                                <li><span>Tax</span><span>Calculated at checkout</span></li>
                                <li><hr /></li>
                                <li className="total"><span>Gross Total</span><span>{totals ? formatPrice(grossTotal) : "—"}</span></li>
                                <li><hr /></li>
                                <li>
                                    <div className="form-group">
                                        <label htmlFor="coupon">Have a coupon?</label>
                                        <div className="input-group">
                                            <input
                                                type="text"
                                                className="form-control"
                                                id="coupon"
                                                placeholder="Enter coupon code"
                                                value={couponInput}
                                                onChange={(e) => setCouponInput(e.target.value)}
                                                onKeyDown={(e) => e.key === "Enter" && applyCoupon()}
                                            />
                                            <button className="btn btn-secondary" type="button" onClick={applyCoupon}>Apply</button>
                                        </div>
                                        {(couponRejected || (coupon && coupon.ok)) && (
                                            <p role="status" style={{ ...NOTE_STYLE, color: couponRejected ? "#d62828" : "#2a7a3b" }}>
                                                {couponRejected || `Coupon ${coupon.code} applied`}
                                            </p>
                                        )}
                                    </div>
                                </li>
                                <li><hr /></li>
                                <li className="total"><span>Net Total</span><span>{totals ? formatPrice(grossTotal) : "—"}</span></li>
                            </ul>

                            {canCheckout ? (
                                <Link href="/checkout" className="btn btn-primary w-100">Proceed to Checkout</Link>
                            ) : (
                                <a className="btn btn-primary w-100 disabled" role="link" aria-disabled="true" tabIndex={-1}>Proceed to Checkout</a>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
}
