"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

const JSON_HEADERS = { "Content-Type": "application/json" };
const START_FAILED = "Could not start the payment. Please try again.";
const CAPTURE_FAILED = "Payment couldn't be confirmed — please contact us";
const SDK_FAILED = "PayPal couldn't be loaded. Please check your connection or disable content blockers, then reload the page.";
const RENDER_FAILED = "The PayPal buttons couldn't be shown. Please reload the page and try again.";
const DECLINED = "Your payment was declined — please try another payment method.";

async function postJson(url, body) {
    const res = await fetch(url, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
    let json = null;
    try {
        json = await res.json();
    } catch {
        json = null;
    }
    return { status: res.status, ok: res.ok, json };
}

/**
 * PayPal Buttons for the store order. Mounted by the parent only while the form is valid, so the
 * widget re-renders only when validity flips. Everything the buttons need at click time is read
 * through refs, so createOrder always posts the current form state.
 *
 * getBody() -> checkout request body; onPaid({ orderId, pending, message }); onError(message);
 * onLocked(message): the payment must not be retried (amount mismatch) — the parent hides the buttons.
 * A decline (402) or any other failure goes to onError: the cart is kept and the buttons stay usable.
 */
export default function StorePayPalButtons({ getBody, onPaid, onError, onLocked }) {
    const containerRef = useRef(null);
    const [sdkReady, setSdkReady] = useState(false);
    const clientId = process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID;

    const propsRef = useRef({ getBody, onPaid, onError, onLocked });
    useEffect(() => {
        propsRef.current = { getBody, onPaid, onError, onLocked };
    });
    const orderIdRef = useRef("");
    const reportedRef = useRef(false);

    useEffect(() => {
        if (!sdkReady || !window.paypal || !containerRef.current) return undefined;
        const container = containerRef.current;
        container.innerHTML = "";

        const report = (message) => {
            reportedRef.current = true;
            propsRef.current.onError(message);
        };

        const buttons = window.paypal.Buttons({
            style: { layout: "vertical", color: "gold", shape: "pill", label: "pay" },
            createOrder: async () => {
                reportedRef.current = false;
                propsRef.current.onError("");
                const { ok, json } = await postJson("/api/store/checkout", propsRef.current.getBody());
                if (!ok || !json || !json.success) {
                    const message = (json && json.error) || START_FAILED;
                    report(message);
                    throw new Error(message);
                }
                orderIdRef.current = json.data.orderId;
                return json.data.paypalOrderId;
            },
            onApprove: async (data) => {
                const orderId = orderIdRef.current;
                try {
                    const { status, ok, json } = await postJson(`/api/store/orders/${orderId}/capture`, { paypalOrderId: data.orderID });
                    if (ok || status === 202) {
                        propsRef.current.onPaid({ orderId, pending: status === 202, message: status === 202 ? (json && json.error) || "" : "" });
                        return;
                    }
                    const message = (json && json.error) || (status === 402 ? DECLINED : CAPTURE_FAILED);
                    if (json && json.code === "amount_mismatch") {
                        reportedRef.current = true;
                        propsRef.current.onLocked(message);
                        return;
                    }
                    // 402 (declined) and other failures: show why; the cart stays and the buyer can try again.
                    report(message);
                } catch {
                    report(CAPTURE_FAILED);
                }
            },
            onError: () => {
                // createOrder/onApprove already showed a specific message; don't overwrite it.
                if (!reportedRef.current) report("PayPal ran into a problem. Please try again.");
            },
        });

        let closed = false;
        // render() returns a promise that rejects (or may throw) when the buttons can't be shown.
        (async () => buttons.render(container))().catch(() => {
            if (!closed) report(RENDER_FAILED);
        });
        return () => {
            closed = true;
            buttons.close?.();
        };
    }, [sdkReady]);

    if (!clientId) {
        return <p role="alert" style={{ color: "#d62828", fontSize: 14 }}>Payments aren&apos;t configured yet. Please contact us.</p>;
    }

    return (
        <div>
            <Script
                src={`https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(clientId)}&currency=USD`}
                strategy="afterInteractive"
                // onReady (unlike onLoad) also fires on a remount after the SDK is already on the page.
                onReady={() => setSdkReady(true)}
                // Without this a blocked or failed SDK leaves the buyer with no pay button and no message.
                onError={() => propsRef.current.onError(SDK_FAILED)}
            />
            <div ref={containerRef} />
        </div>
    );
}
