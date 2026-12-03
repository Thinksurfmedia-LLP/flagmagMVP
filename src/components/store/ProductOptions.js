"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { variantStockLine, isSelectable, addableQty } from "@/lib/store/stockPolicy";
import { addLine, readCart, writeCart, setPreferredFulfilment } from "@/lib/store/cart";
import AddedToast from "@/components/store/AddedToast";
import { colorImageFor, sizeLabel } from "@/lib/store/badges";
import { optionsOf, findVariant, shipCopy, MAX_QTY } from "@/lib/store/productSelection";
import SizeGuideModal from "@/components/store/SizeGuideModal";

const UNAVAILABLE_STYLE = { opacity: 0.4 };
// Bootstrap paints disabled buttons with its own blue; keep the theme red at Bootstrap's disabled opacity.
const DISABLED_PRIMARY = {
    "--bs-btn-disabled-bg": "#FF1E00",
    "--bs-btn-disabled-border-color": "#FF1E00",
    "--bs-btn-disabled-color": "#fff",
};

// Keep the Ship / Pick Up copy clear of the icon style.css draws at 85% across the label.
const SHIP_LABEL_STYLE = { paddingRight: "calc(15% + 48px)" };

const DEFAULT_POLICY = "stop";
const ALL_IN_CART = "You already have all available stock in your cart";

/**
 * Colour photos, sizes (+ Size & Fit Guide), quantity, Ship / Pick Up and Add to Bag.
 * @param {{
 *   product: { _id: string, soldOutPolicy?: "stop"|"backorder", variants: object[], images: string[], colorImages: object[] },
 *   initial: { color: string, size: string, qty: number },
 *   sizeGuide: { text: string, image: string },
 *   onChange?: (sel: { variant: object|null, qty: number, fulfilment: "ship"|"pick"|null, color: string, size: string }) => void
 * }} props
 */
export default function ProductOptions({ product, initial, sizeGuide, onChange }) {
    const variants = useMemo(() => product.variants || [], [product.variants]);
    const { colors, sizes } = useMemo(() => optionsOf(variants), [variants]);

    const [selection, setSelection] = useState({ color: initial.color, size: initial.size });
    const [rawQty, setRawQty] = useState(initial.qty);
    // Neither box starts checked, as in the template (ruling F7).
    const [fulfilment, setFulfilment] = useState(null);
    const [isGuideOpen, setIsGuideOpen] = useState(false);
    const [isAdded, setIsAdded] = useState(false);
    const [toastMessage, setToastMessage] = useState("Added to cart");
    const hideAdded = useCallback(() => setIsAdded(false), []);

    const isSizeChosen = sizes.length === 0 || selection.size !== "";
    const variant = isSizeChosen ? findVariant(variants, selection.color, selection.size) : null;
    const policy = product.soldOutPolicy || DEFAULT_POLICY;
    const canSelect = (v) => Boolean(v) && isSelectable({ stock: v.stock, policy });
    const isBackorder = policy === "backorder";
    const isAllOut = !variants.some(canSelect);
    const isVariantSelectable = canSelect(variant);
    const isQtyDisabled = isAllOut || (variant !== null && !isVariantSelectable);
    const maxQty = variant && !isBackorder ? Math.max(1, Math.min(variant.stock, MAX_QTY)) : MAX_QTY;
    const qty = Math.min(Math.max(rawQty, 1), maxQty);
    const copy = shipCopy(isSizeChosen);
    let stockLine = "";
    if (variant) stockLine = variantStockLine({ stock: variant.stock, policy });
    else if (isAllOut) stockLine = variantStockLine({ stock: 0, policy });
    const variantId = variant?._id;

    const onChangeRef = useRef(onChange);
    useEffect(() => {
        onChangeRef.current = onChange;
    });
    useEffect(() => {
        onChangeRef.current?.({ variant, qty, fulfilment, color: selection.color, size: selection.size });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [variantId, qty, fulfilment, selection.color, selection.size]);

    const sizeAvailable = (size, color) => canSelect(findVariant(variants, color, size));
    const colorAvailable = (color) => variants.some((v) => v.color === color && canSelect(v));

    const chooseColor = (color) => {
        const size = sizeAvailable(selection.size, color) ? selection.size : "";
        setSelection({ color, size: sizes.length ? size : "" });
    };

    const parseQty = (text) => {
        const n = parseInt(text.replace(/\D/g, ""), 10);
        setRawQty(Number.isNaN(n) ? 1 : n);
    };
    const step = (delta) => {
        if (!isQtyDisabled) setRawQty(qty + delta);
    };
    const stepKey = (delta) => (e) => {
        if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            step(delta);
        }
    };

    const chooseFulfilment = (value) => {
        setFulfilment(value);
        const cart = readCart();
        // Only persist once there is a cart; addToCart re-applies the choice.
        if (cart.items.length > 0) writeCart(setPreferredFulfilment(cart, value === "pick" ? "pickup" : value));
    };

    const addToCart = () => {
        if (!variant || !isVariantSelectable) return;
        const current = readCart();
        const inCart = current.items.find((l) => l.variantId === variant._id)?.qty || 0;
        const amount = addableQty({ stock: variant.stock, policy, inCart, requested: qty });
        if (amount < 1) {
            setToastMessage(ALL_IN_CART);
            setIsAdded(true);
            return;
        }
        let cart = addLine(current, { productId: product._id, variantId: variant._id, qty: amount });
        if (fulfilment) cart = setPreferredFulfilment(cart, fulfilment === "pick" ? "pickup" : fulfilment);
        writeCart(cart);
        setToastMessage("Added to cart");
        setIsAdded(true);
    };

    return (
        <>
            {colors.length > 0 && (
                <div className="product-image-variant">
                    <h4>{selection.color}{variant?.sku ? ` - ${variant.sku}` : ""}</h4>
                    <div className="form-group" role="radiogroup" aria-label="Colour" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                        {colors.map((color, index) => (
                            <div className="form-check" key={color}>
                                <input type="radio" name="image-variant" id={`img-${index}`}
                                    checked={selection.color === color} disabled={!colorAvailable(color)}
                                    onChange={() => chooseColor(color)} />
                                <label htmlFor={`img-${index}`} title={color} style={colorAvailable(color) ? undefined : UNAVAILABLE_STYLE}>
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={colorImageFor(product, color) || "/assets/images/product1.jpg"} alt={color} />
                                </label>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {sizes.length > 0 && (
                <div className="size-wrap">
                    <div className="size-row">
                        <h4>Size</h4>
                        <h4><a href="#" onClick={(e) => { e.preventDefault(); setIsGuideOpen(true); }}>Size &amp; Fit Guide</a></h4>
                    </div>
                    <div className="form-group" role="radiogroup" aria-label="Size">
                        {sizes.map((size, index) => {
                            const isAvailable = sizeAvailable(size, selection.color);
                            return (
                                <div className="form-check" key={size}>
                                    <input type="radio" name="size-variant" id={`size-${index}`}
                                        checked={selection.size === size} disabled={!isAvailable}
                                        onChange={() => setSelection({ ...selection, size })} />
                                    <label htmlFor={`size-${index}`} style={isAvailable ? undefined : UNAVAILABLE_STYLE}>{sizeLabel(size)}</label>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            <p className={stockLine ? "mt-3 mb-0" : "m-0"} aria-live="polite">{stockLine}</p>

            <div className="quantity-wrap">
                <h4>Quantity</h4>
                <div className="number-spinner qty">
                    <span className="ns-btn">
                        <a role="button" tabIndex={isQtyDisabled ? -1 : 0} aria-label="Decrease quantity" aria-disabled={isQtyDisabled || qty <= 1}
                            data-dir="dwn" onClick={() => step(-1)} onKeyDown={stepKey(-1)}>
                            <i className="fa-solid fa-minus"></i>
                        </a>
                    </span>
                    <input type="text" inputMode="numeric" className="pl-ns-value" value={qty} maxLength={2}
                        disabled={isQtyDisabled} aria-label="Quantity" onChange={(e) => parseQty(e.target.value)} />
                    <span className="ns-btn">
                        <a role="button" tabIndex={isQtyDisabled ? -1 : 0} aria-label="Increase quantity" aria-disabled={isQtyDisabled || qty >= maxQty}
                            data-dir="up" onClick={() => step(1)} onKeyDown={stepKey(1)}>
                            <i className="fa-solid fa-plus"></i>
                        </a>
                    </span>
                </div>
            </div>

            <div className="ship-type" role="radiogroup" aria-label="Delivery">
                <div className="form-check">
                    <input type="radio" name="ship-type" id="st1" checked={fulfilment === "ship"} onChange={() => chooseFulfilment("ship")} />
                    <label htmlFor="st1" className="ship" style={SHIP_LABEL_STYLE}>
                        <h6>Ship</h6>
                        <p>{copy.ship}</p>
                    </label>
                </div>
                <div className="form-check">
                    <input type="radio" name="ship-type" id="st2" checked={fulfilment === "pick"} onChange={() => chooseFulfilment("pick")} />
                    <label htmlFor="st2" className="pick" style={SHIP_LABEL_STYLE}>
                        <h6>Pick Up</h6>
                        <p>{copy.pick}</p>
                    </label>
                </div>
            </div>

            <button type="button" className="btn btn-primary w-100" disabled={!isVariantSelectable}
                style={DISABLED_PRIMARY} onClick={addToCart}>Add to Bag</button>
            <div className="mt-2 text-center">
                <AddedToast isVisible={isAdded} onHide={hideAdded} message={toastMessage} href="/cart" linkText="View cart" />
            </div>

            {isGuideOpen && (
                <SizeGuideModal text={sizeGuide.text} image={sizeGuide.image} onClose={() => setIsGuideOpen(false)} />
            )}
        </>
    );
}
