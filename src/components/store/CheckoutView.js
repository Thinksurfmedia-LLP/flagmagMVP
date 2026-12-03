"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatPrice } from "@/lib/store/pricing";
import { US_STATES } from "@/lib/store/usStates";
import { readCart, writeCart, setCoupon, CHANGE_EVENT } from "@/lib/store/cart";
import StorePayPalButtons from "@/components/store/StorePayPalButtons";

const REQUOTE_DELAY_MS = 300;
const PHONE_RE = /^[0-9+()\-\s.]{7,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ZIP_RE = /^\d{5}(-?\d{4})?$/;
const ERROR_STYLE = { color: "#d62828", fontSize: 13, margin: "6px 0 0" };
const NOTE_STYLE = { fontSize: 13, margin: "6px 0 0" };
const NOTE_COPY = "NOTE: To get you your gear as fast as possible, we may ship your order in multiple packages that arrive on different days.";
const EMPTY_ADDRESS = { fullAddress: "", houseNo: "", street: "", city: "", zip: "", state: "" };
const EMPTY_PICKUP = { state: "", city: "" };
const EMPTY_CART = { items: [], couponCode: "", preferredFulfilment: "" };

const money = (n) => formatPrice(Number(n) || 0);

/** Client-side mirror of the server's checkoutInput rules; returns the first problem, or "". */
function firstMissing({ contact, address, pickup, isPickup }) {
    const name = contact.name.trim();
    if (name.length < 1 || name.length > 100) return "Enter your full name";
    if (!PHONE_RE.test(contact.phone.trim())) return "Enter a valid phone number";
    if (!EMAIL_RE.test(contact.email.trim())) return "Enter a valid email address";
    if (isPickup) {
        if (!pickup.state) return "Choose a pickup state";
        return pickup.city ? "" : "Choose a pickup city";
    }
    if (!address.fullAddress.trim()) return "Enter your full address";
    if (!address.city.trim()) return "Enter your city";
    if (!ZIP_RE.test(address.zip.trim())) return "Enter a valid ZIP code";
    return address.state ? "" : "Choose a state";
}

function StateSelect({ id, value, onChange }) {
    return (
        <select id={id} className="form-control" value={value} onChange={(e) => onChange(e.target.value)} aria-label="State">
            <option value="">State *</option>
            {US_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
        </select>
    );
}

function ShippingMethods({ methods, selectedId, onSelect }) {
    return (
        <div className="item">
            <h4>Shipping Method</h4>
            <p>{NOTE_COPY}</p>
            <div className="form-group">
                {methods.map((m) => {
                    const id = `sm-${m.id}`;
                    return (
                        <div className="form-check" key={m.id}>
                            <input type="radio" name="shipping" id={id} checked={selectedId === m.id} onChange={() => onSelect(m.id)} />
                            <label htmlFor={id} className="shipping-area">
                                <div className="lf">
                                    <h6>{m.name}</h6>
                                    <p>{m.arrival}</p>
                                </div>
                                <div className="rt">
                                    <span>{money(m.price)}</span>
                                </div>
                            </label>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

function DeliveryAddress({ address, onField }) {
    const bind = (key) => ({ value: address[key], onChange: (e) => onField(key, e.target.value) });
    return (
        <div className="item">
            <h4>Delivery Address</h4>
            <p>{NOTE_COPY}</p>
            <div className="form-group">
                <input type="text" className="form-control" placeholder="Full Address *" maxLength={200} autoComplete="street-address" {...bind("fullAddress")} />
                <div className="row gy-3">
                    <div className="col-sm-6">
                        <input type="text" className="form-control" placeholder="House No." maxLength={50} {...bind("houseNo")} />
                    </div>
                    <div className="col-sm-6">
                        <input type="text" className="form-control" placeholder="Street Name" maxLength={200} {...bind("street")} />
                    </div>
                    <div className="col-sm-6">
                        <input type="text" className="form-control" placeholder="City *" maxLength={100} autoComplete="address-level2" {...bind("city")} />
                    </div>
                    <div className="col-sm-6">
                        <input type="text" className="form-control" placeholder="ZIP *" inputMode="numeric" maxLength={10} autoComplete="postal-code" {...bind("zip")} />
                    </div>
                    <div className="col-sm-6">
                        <StateSelect id="ship-state" value={address.state} onChange={(v) => onField("state", v)} />
                    </div>
                    <div className="col-sm-6">
                        <input type="text" className="form-control" value="United States" readOnly aria-label="Country" />
                    </div>
                </div>
            </div>
        </div>
    );
}

function PickupLocation({ pickup, cities, citiesLoading, citiesError, onState, onCity }) {
    return (
        <div className="item">
            <h4>Pickup location</h4>
            <p>{NOTE_COPY}</p>
            <div className="form-group">
                <div className="row gy-3">
                    <div className="col-sm-6">
                        <StateSelect id="pickup-state" value={pickup.state} onChange={onState} />
                    </div>
                    <div className="col-sm-6">
                        <select
                            id="pickup-city"
                            className="form-control"
                            value={pickup.city}
                            disabled={!pickup.state || citiesLoading}
                            onChange={(e) => onCity(e.target.value)}
                            aria-label="City"
                        >
                            <option value="">{citiesLoading ? "Loading cities…" : "City *"}</option>
                            {cities.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                    </div>
                </div>
                {citiesError && <p role="alert" style={ERROR_STYLE}>{citiesError}</p>}
            </div>
        </div>
    );
}

function SummaryLines({ totals, giftWrapSelected, coupon }) {
    const show = (pick) => (totals ? money(pick(totals)) : "—");
    return (
        <>
            <li><span>Subtotal</span><span>{show((t) => t.subtotal)}</span></li>
            {totals && totals.discount > 0 && (
                <li><span>Discount{coupon && coupon.ok ? ` (${coupon.code})` : ""}</span><span>-{money(totals.discount)}</span></li>
            )}
            {giftWrapSelected && <li><span>Gift wrap</span><span>{show((t) => t.giftWrap)}</span></li>}
            <li><span>Shipping</span><span>{show((t) => t.shipping)}</span></li>
            <li><span>Tax</span><span>{show((t) => t.tax)}</span></li>
            <li><hr /></li>
            <li className="total"><span>Gross Total</span><span>{show((t) => t.total)}</span></li>
        </>
    );
}

function PendingNotice({ orderId, message }) {
    return (
        <section className="checkout-section section-padding">
            <div className="container">
                <div className="checkout text-center">
                    <h3>Thank you</h3>
                    <p role="status">{message}</p>
                    <Link href={`/store/order/${orderId}`} className="btn btn-primary">View your order</Link>
                </div>
            </div>
        </section>
    );
}

export default function CheckoutView({ user, methods, giftWrap }) {
    const router = useRouter();
    const [cart, setCart] = useState(null);
    const [contact, setContact] = useState({ name: user.name, phone: user.phone, email: user.email });
    const [address, setAddress] = useState(EMPTY_ADDRESS);
    const [pickup, setPickup] = useState(EMPTY_PICKUP);
    const [chosenId, setChosenId] = useState("");
    const [wrapChecked, setWrapChecked] = useState(false);
    const [couponInput, setCouponInput] = useState("");
    const [couponRejected, setCouponRejected] = useState("");
    const [quote, setQuote] = useState(null);
    const [quoteFailed, setQuoteFailed] = useState(false);
    const [cities, setCities] = useState([]);
    const [citiesLoading, setCitiesLoading] = useState(false);
    const [citiesError, setCitiesError] = useState("");
    const [payError, setPayError] = useState("");
    const [payLocked, setPayLocked] = useState(""); // amount mismatch: no more PayPal tries this session
    const [pending, setPending] = useState(null);
    const couponSeeded = useRef(false);
    const doneRef = useRef(false);
    const cityCache = useRef(new Map());
    const wantedState = useRef("");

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
        if (cart && cart.items.length === 0 && !doneRef.current) router.replace("/cart");
    }, [cart, router]);

    useEffect(() => {
        if (cart && !couponSeeded.current) {
            couponSeeded.current = true;
            setCouponInput(cart.couponCode);
        }
    }, [cart]);

    const method = useMemo(() => {
        if (methods.length === 0) return null;
        const chosen = methods.find((m) => m.id === chosenId);
        if (chosen) return chosen;
        const wanted = cart && cart.preferredFulfilment;
        return methods.find((m) => m.type === wanted) || methods[0];
    }, [methods, chosenId, cart]);
    const isPickup = Boolean(method) && method.type === "pickup";
    const taxState = isPickup ? pickup.state : address.state;
    const giftWrapSelected = giftWrap.enabled && wrapChecked;

    const quoteKey = cart && method
        ? JSON.stringify([cart.items, cart.couponCode, method.id, taxState, giftWrapSelected])
        : null;
    useEffect(() => {
        if (!quoteKey) return undefined;
        const [items, couponCode, shippingMethodId, state, giftWrapOn] = JSON.parse(quoteKey);
        if (items.length === 0) return undefined;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const res = await fetch("/api/store/cart/quote", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ items, couponCode, shippingMethodId, taxState: state, giftWrap: giftWrapOn }),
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

    const loadCities = useCallback(async (state) => {
        wantedState.current = state;
        setCitiesError("");
        setCities([]);
        if (!state) return;
        const cached = cityCache.current.get(state);
        if (cached) {
            setCities(cached);
            return;
        }
        setCitiesLoading(true);
        try {
            const res = await fetch(`/api/store/us-cities?state=${encodeURIComponent(state)}`);
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || "Could not load cities");
            cityCache.current.set(state, json.data.cities);
            if (wantedState.current === state) setCities(json.data.cities);
        } catch {
            if (wantedState.current === state) setCitiesError("Couldn't load cities. Please try again.");
        } finally {
            if (wantedState.current === state) setCitiesLoading(false);
        }
    }, []);

    const onPickupState = (state) => {
        setPickup({ state, city: "" });
        loadCities(state);
    };

    const missing = method ? firstMissing({ contact, address, pickup, isPickup }) : "Shipping isn't available right now";
    const quoteData = quote && quote.key === quoteKey ? quote.data : null;
    const hasLineError = quoteData ? quoteData.lines.some((l) => l.error) : false;
    const quoteProblem = hasLineError ? "Some items in your cart are unavailable" : (quoteData && quoteData.methodError) || "";
    // Never offer PayPal without a server quote for the current cart and options.
    const quoteMissing = quoteData ? "" : quoteFailed ? "Totals unavailable — please try again" : "Calculating your totals…";
    const blocker = missing || quoteMissing || quoteProblem;

    // The PayPal callbacks read the form through this ref so they always post the current state.
    const formRef = useRef();
    useEffect(() => {
        formRef.current = { contact, address, pickup, isPickup, method, giftWrapSelected };
    });
    const getBody = useCallback(() => {
        const f = formRef.current;
        const current = readCart();
        const body = {
            items: current.items,
            couponCode: current.couponCode,
            contact: { name: f.contact.name.trim(), phone: f.contact.phone.trim(), email: f.contact.email.trim() },
            shippingMethodId: f.method.id,
            giftWrap: f.giftWrapSelected,
        };
        if (f.isPickup) return { ...body, pickup: { state: f.pickup.state, city: f.pickup.city } };
        const a = f.address;
        return {
            ...body,
            address: {
                fullAddress: a.fullAddress.trim(), houseNo: a.houseNo.trim(), street: a.street.trim(),
                city: a.city.trim(), state: a.state, zip: a.zip.trim(),
            },
        };
    }, []);

    const onPaid = useCallback(({ orderId, pending: isPending, message }) => {
        doneRef.current = true;
        writeCart(EMPTY_CART);
        if (isPending) setPending({ orderId, message });
        else router.push(`/store/order/${orderId}`);
    }, [router]);

    if (pending) return <PendingNotice orderId={pending.orderId} message={pending.message} />;
    if (!cart || cart.items.length === 0) return <section className="checkout-section section-padding"><div className="container" /></section>;

    const setContactField = (key) => (e) => setContact((prev) => ({ ...prev, [key]: e.target.value }));
    const setAddressField = (key, value) => setAddress((prev) => ({ ...prev, [key]: value }));
    const applyCoupon = () => {
        setCouponRejected("");
        writeCart(setCoupon(readCart(), couponInput));
    };
    const totals = quoteData ? quoteData.totals : null;
    const coupon = quoteData ? quoteData.coupon : null;

    return (
        <section className="checkout-section section-padding">
            <div className="container">
                <div className="row gx-xxl-5">
                    <div className="col-lg-7 col-xxl-8">
                        <div className="checkout">
                            <div className="heading-part">
                                <h3>Checkout</h3>
                                {user.email && <span style={{ marginLeft: "auto" }}>Signed in as {user.email}</span>}
                                <a href="/login?redirect=/checkout" className="btn btn-info-primary">
                                    {user.email ? "Switch account" : "Already have an account"}
                                </a>
                            </div>

                            <div className="item">
                                <h4>Contact Information</h4>
                                <p>{NOTE_COPY}</p>
                                <div className="form-group">
                                    <input type="text" className="form-control" placeholder="Full Name" maxLength={100} autoComplete="name" value={contact.name} onChange={setContactField("name")} />
                                    <div className="row gy-4">
                                        <div className="col-sm-6">
                                            <input type="tel" className="form-control" placeholder="Phone Number" maxLength={30} autoComplete="tel" value={contact.phone} onChange={setContactField("phone")} />
                                        </div>
                                        <div className="col-sm-6">
                                            <input type="email" className="form-control" placeholder="Email Address" maxLength={200} autoComplete="email" value={contact.email} onChange={setContactField("email")} />
                                        </div>
                                    </div>
                                </div>
                            </div>

                            <ShippingMethods methods={methods} selectedId={method ? method.id : ""} onSelect={setChosenId} />

                            {isPickup ? (
                                <PickupLocation
                                    pickup={pickup}
                                    cities={cities}
                                    citiesLoading={citiesLoading}
                                    citiesError={citiesError}
                                    onState={onPickupState}
                                    onCity={(city) => setPickup((prev) => ({ ...prev, city }))}
                                />
                            ) : (
                                <DeliveryAddress address={address} onField={setAddressField} />
                            )}

                            {giftWrap.enabled && (
                                <div className="item gift">
                                    <div className="heading-part">
                                        <h3>Gift Options</h3>
                                        <div className="form-group">
                                            <div className="form-check">
                                                <input type="checkbox" name="Gift" id="gift-wrap" checked={wrapChecked} onChange={(e) => setWrapChecked(e.target.checked)} />
                                                <label htmlFor="gift-wrap" className="gift-area">
                                                    <span>Add a gift wrap ({money(giftWrap.price)})</span>
                                                </label>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                    <div className="col-lg-5 col-xxl-4">
                        <div className="order-summary">
                            <h4>Order Summary</h4>
                            <ul>
                                <SummaryLines totals={totals} giftWrapSelected={giftWrapSelected} coupon={coupon} />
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
                                <li className="total"><span>Net Total</span><span>{totals ? money(totals.total) : "—"}</span></li>
                            </ul>

                            {quoteFailed && <p role="alert" style={ERROR_STYLE}>We could not refresh your totals. Please try again.</p>}
                            {payError && !payLocked && <p role="alert" style={ERROR_STYLE}>{payError}</p>}
                            {payLocked ? (
                                <>
                                    <p role="alert" style={ERROR_STYLE}>{payLocked}<br />Please don&apos;t retry — we&apos;ll contact you.</p>
                                    <button type="button" className="btn btn-primary w-100" disabled>Proceed to Checkout</button>
                                </>
                            ) : blocker ? (
                                <>
                                    <button type="button" className="btn btn-primary w-100" disabled>Proceed to Checkout</button>
                                    <p style={NOTE_STYLE}>{blocker}</p>
                                </>
                            ) : (
                                <StorePayPalButtons getBody={getBody} onPaid={onPaid} onError={setPayError} onLocked={setPayLocked} />
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
}
