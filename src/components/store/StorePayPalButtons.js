"use client";

import { useEffect, useRef, useState } from "react";
import Script from "next/script";

const JSON_HEADERS = { "Content-Type": "application/json" };
const START_FAILED = "Could not start the payment. Please try again.";
const CAPTURE_FAILED = "Payment couldn't be confirmed — please contact us";
const SDK_FAILED = "PayPal couldn't be loaded. Please check your connection or disable content blockers, then reload the page.";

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
 * getBody() -> checkout request body; onPaid({ orderId, pending, message }); onError(message).
 */
export default function StorePayPalButtons({ getBody, onPaid, onError }) {
    const containerRef = useRef(null);
    const [sdkReady, setSdkReady] = useState(false);
    const clientId = process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID;

    const propsRef = useRef({ getBody, onPaid, onError });
    useEffect(() => {
        propsRef.current = { getBody, onPaid, onError };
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
                    report((json && json.error) || CAPTURE_FAILED);
                } catch {
                    report(CAPTURE_FAILED);
                }
            },
            onError: () => {
                // createOrder/onApprove already showed a specific message; don't overwrite it.
                if (!reportedRef.current) report("PayPal ran into a problem. Please try again.");
            },
        });

        buttons.render(container);
        return () => {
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
