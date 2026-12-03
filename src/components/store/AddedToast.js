"use client";

import { useEffect } from "react";
import Link from "next/link";

const TOAST_MS = 4000;
const toastStyle = {
    position: "fixed", left: "50%", bottom: 30, transform: "translateX(-50%)", zIndex: 100000,
    background: "#1f2022", color: "#fff", border: "1px solid #4f4f51", borderRadius: 36,
    padding: "10px 22px", fontSize: 14, textTransform: "none", fontWeight: 400,
};

/**
 * Inline status toast: "<message> · <link>". The live region is always mounted (visually
 * hidden when empty) so screen readers announce the text when it appears.
 * @param {{ isVisible: boolean, onHide: () => void, message: string, href: string, linkText: string }} props
 */
export default function AddedToast({ isVisible, onHide, message, href, linkText }) {
    useEffect(() => {
        if (!isVisible) return undefined;
        const timer = setTimeout(onHide, TOAST_MS);
        return () => clearTimeout(timer);
    }, [isVisible, onHide]);

    return (
        <span role="status" aria-live="polite" className={isVisible ? undefined : "visually-hidden"}
            style={isVisible ? toastStyle : undefined}>
            {isVisible && (<>{message} &middot; <Link href={href} style={{ color: "#fff", textDecoration: "underline" }}>{linkText}</Link></>)}
        </span>
    );
}
