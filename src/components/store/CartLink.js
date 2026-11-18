"use client";

import Link from "next/link";
import { useCartCount } from "@/components/store/useStoreCounts";

/** "My Cart" button with a count badge once something is in the cart. */
export default function CartLink() {
    const count = useCartCount();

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
