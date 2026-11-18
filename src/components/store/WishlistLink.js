"use client";

import Link from "next/link";
import { useWishlistCount } from "@/components/store/useStoreCounts";

/** "My Wishlist" button with a count badge once something is saved. */
export default function WishlistLink() {
    const count = useWishlistCount();

    return (
        <Link href="/wishlist" className="btn btn-info-primary">
            My Wishlist
            {count > 0 && (
                <span className="badge rounded-pill ms-2" style={{ background: "#FF1E00", color: "#fff" }}>
                    {count}<span className="visually-hidden"> saved items</span>
                </span>
            )}
        </Link>
    );
}
