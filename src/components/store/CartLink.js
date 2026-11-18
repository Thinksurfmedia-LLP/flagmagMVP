"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { readCart, lineCount, CHANGE_EVENT, STORAGE_KEY } from "@/lib/store/cart";

/** "My Cart" button with a count badge once something is in the cart. */
export default function CartLink() {
    const [count, setCount] = useState(0);

    useEffect(() => {
        const sync = () => setCount(lineCount(readCart()));
        // `storage` fires for every key; only the cart's matters (null key = storage cleared).
        const onStorage = (e) => {
            if (e.key === null || e.key === STORAGE_KEY) sync();
        };
        sync();
        window.addEventListener(CHANGE_EVENT, sync);
        window.addEventListener("storage", onStorage);
        return () => {
            window.removeEventListener(CHANGE_EVENT, sync);
            window.removeEventListener("storage", onStorage);
        };
    }, []);

    return (
        <Link href="/cart" className="btn btn-info-primary">
            My Cart
            {count > 0 && (
                <span className="badge rounded-pill ms-2" style={{ background: "#FF1E00", color: "#fff" }}>
                    {count}<span className="visually-hidden"> items in cart</span>
                </span>
            )}
        </Link>
    );
}
