"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { cardSubtitle } from "@/lib/store/badges";
import { formatPrice, discountPercent } from "@/lib/store/pricing";
import { isSelectable, variantStockLine, addableQty } from "@/lib/store/stockPolicy";
import { addLine, readCart, writeCart } from "@/lib/store/cart";
import AddedToast from "@/components/store/AddedToast";

const FALLBACK_IMAGE = "/assets/images/product1.jpg";
const MAX_QTY = 99;
// Template card photos are 294x320; a fixed box keeps every card in a row the same height.
const IMAGE_STYLE = { display: "block", width: "100%", aspectRatio: "294 / 320", objectFit: "cover" };

const ALL_IN_CART = "You already have all available stock in your cart";

/** @param {{ product: object }} props serialized product */
export default function ProductCard({ product }) {
    const [wrapHeight, setWrapHeight] = useState(0);
    const [qty, setQty] = useState(1);
    const [isAdded, setIsAdded] = useState(false);
    const [toastMessage, setToastMessage] = useState("Added to cart");
    const hideAdded = useCallback(() => setIsAdded(false), []);
    const href = `/store/${product.slug}`;
    const percent = discountPercent(product.price, product.compareAtPrice);
    const variants = product.variants || [];
    const policy = product.soldOutPolicy || "stop";
    const isOut = !variants.some((v) => isSelectable({ stock: v.stock, policy }));
    const soldOutLabel = variantStockLine({ stock: 0, policy });
    // One selectable variant: nothing to choose, so the card can add straight to the cart.
    const quickVariant = variants.length === 1 && isSelectable({ stock: variants[0].stock, policy }) ? variants[0] : null;
    // Under stop the qty box never exceeds stock; back-order is capped at the 99 line limit.
    const maxQty = quickVariant && policy !== "backorder" ? Math.max(1, Math.min(quickVariant.stock, MAX_QTY)) : MAX_QTY;
    const clampQty = (n) => Math.min(maxQty, Math.max(1, n));
    const addToCart = () => {
        const current = readCart();
        const inCart = current.items.find((l) => l.variantId === quickVariant._id)?.qty || 0;
        const amount = addableQty({ stock: quickVariant.stock, policy, inCart, requested: qty });
        if (amount < 1) {
            setToastMessage(ALL_IN_CART);
            setIsAdded(true);
            return;
        }
        writeCart(addLine(current, { productId: product._id, variantId: quickVariant._id, qty: amount }));
        setQty(1);
        setToastMessage("Added to cart");
        setIsAdded(true);
    };

    // Same reveal the template's jQuery did: grow the button wrap, pull content up.
    const reveal = (el) => setWrapHeight(el.querySelector(".buttom-wrap")?.scrollHeight || 0);
    const hide = () => setWrapHeight(0);
    const step = (delta) => setQty((q) => clampQty(q + delta));
    const stepKey = (delta) => (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); step(delta); }
    };
    const onQtyInput = (text) => {
        const digits = text.replace(/\D/g, "");
        if (digits !== "") setQty(clampQty(Number(digits)));
    };

    return (
        <div className="product-card" onMouseEnter={(e) => reveal(e.currentTarget)} onMouseLeave={hide}>
            <div className="product-image-area" style={{ position: "relative" }}>
                <Link href={href}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={product.images?.[0] || FALLBACK_IMAGE} alt={product.name} style={IMAGE_STYLE} />
                </Link>
                {isOut && (
                    <span className="badge text-bg-dark" style={{ position: "absolute", top: 10, left: 10 }}>{soldOutLabel}</span>
                )}
            </div>
            <div className="product-content-area" style={{ marginTop: wrapHeight ? `-${wrapHeight}px` : 0 }}>
                <h5><Link href={href} style={{ color: "inherit", textDecoration: "none" }}>{product.name}</Link></h5>
                <p>{cardSubtitle(product) || " "}</p>
                <div className="price">
                    <span>{formatPrice(product.price)}</span>
                    {percent !== null && (
                        <>
                            <bdi><s>{formatPrice(product.compareAtPrice)}</s></bdi>
                            <bdo>({percent}% OFF)</bdo>
                        </>
                    )}
                </div>
            </div>
            <div className="buttom-wrap" style={{ maxHeight: wrapHeight ? `${wrapHeight}px` : 0 }}>
                <div className="number-spinner qty">
                    <h5>Qty</h5>
                    <span className="ns-btn">
                        <a role="button" tabIndex={0} aria-label="Decrease quantity" data-dir="dwn"
                            onClick={() => step(-1)} onKeyDown={stepKey(-1)}>
                            <i className="fa-solid fa-minus"></i>
                        </a>
                    </span>
                    <input type="text" inputMode="numeric" className="pl-ns-value" value={qty} maxLength={2}
                        aria-label="Quantity" onChange={(e) => onQtyInput(e.target.value)} />
                    <span className="ns-btn">
                        <a role="button" tabIndex={0} aria-label="Increase quantity" data-dir="up"
                            onClick={() => step(1)} onKeyDown={stepKey(1)}>
                            <i className="fa-solid fa-plus"></i>
                        </a>
                    </span>
                </div>
                {quickVariant ? (
                    <>
                        <button type="button" className="btn btn-primary" onClick={addToCart}>Add to cart</button>
                        <AddedToast isVisible={isAdded} onHide={hideAdded} message={toastMessage} href="/cart" linkText="View cart" />
                    </>
                ) : (
                    <Link href={`${href}?qty=${qty}`} className="btn btn-primary">Add to cart</Link>
                )}
            </div>
        </div>
    );
}
