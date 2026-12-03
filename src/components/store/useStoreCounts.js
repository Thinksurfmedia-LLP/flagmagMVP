"use client";

import { useEffect, useState } from "react";
import { readCart, lineCount, CHANGE_EVENT as CART_EVENT, STORAGE_KEY as CART_KEY } from "@/lib/store/cart";
import { readWishlist, CHANGE_EVENT as WISHLIST_EVENT, STORAGE_KEY as WISHLIST_KEY } from "@/lib/store/wishlist";

/**
 * Count that starts at 0 (server + first paint), reads localStorage after mount and
 * stays in sync with same-tab change events and cross-tab `storage` events.
 */
function useStoredCount(read, changeEvent, storageKey) {
    const [count, setCount] = useState(0);

    useEffect(() => {
        const sync = () => setCount(read());
        // `storage` fires for every key; only ours matters (null key = storage cleared).
        const onStorage = (e) => {
            if (e.key === null || e.key === storageKey) sync();
        };
        sync();
        window.addEventListener(changeEvent, sync);
        window.addEventListener("storage", onStorage);
        return () => {
            window.removeEventListener(changeEvent, sync);
            window.removeEventListener("storage", onStorage);
        };
    }, [read, changeEvent, storageKey]);

    return count;
}

const readCartCount = () => lineCount(readCart());
const readWishlistCount = () => readWishlist().length;

export const useCartCount = () => useStoredCount(readCartCount, CART_EVENT, CART_KEY);
export const useWishlistCount = () => useStoredCount(readWishlistCount, WISHLIST_EVENT, WISHLIST_KEY);
