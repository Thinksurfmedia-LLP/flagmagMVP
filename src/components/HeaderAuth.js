"use client";

import Link from "next/link";
import { useState, useRef, useEffect } from "react";
import { useAuth } from "@/components/AuthProvider";
import { useRouter } from "next/navigation";
import PlayerEditModal from "@/components/PlayerEditModal";
import { useCartCount, useWishlistCount } from "@/components/store/useStoreCounts";
import styles from "@/components/HeaderAuth.module.css";

const withCount = (label, n) => (n > 0 ? `${label} (${n})` : label);

/** Menu entries for a role set; `action` items are buttons, the rest are links. */
function buildMenuItems(roles, cartCount, wishlistCount) {
    const isAdmin = roles.includes("admin");
    const isOrganizer = roles.includes("organizer");
    const isPlayer = roles.includes("player");
    const items = [];
    if (isAdmin || isOrganizer) items.push({ key: "dashboard", label: "Dashboard", icon: "fa-gauge", href: "/admin" });
    if (isPlayer && !isAdmin) items.push({ key: "profile", label: "Edit Profile", icon: "fa-user-pen", action: "editProfile" });
    if (!isAdmin) {
        items.push(
            { key: "wishlist", label: withCount("My Wishlist", wishlistCount), icon: "fa-heart", href: "/wishlist" },
            { key: "cart", label: withCount("My Cart", cartCount), icon: "fa-bag-shopping", href: "/cart" },
            { key: "orders", label: "My Orders", icon: "fa-receipt", href: "/store/orders" },
        );
    }
    return items;
}

function MenuItem({ item, onSelect }) {
    const content = (
        <>
            <i className={`fa-solid ${item.icon} ${styles.icon}`}></i>
            {item.label}
        </>
    );
    if (item.href) {
        return <Link href={item.href} role="menuitem" className={styles.item} onClick={onSelect}>{content}</Link>;
    }
    return <button type="button" role="menuitem" className={styles.item} onClick={onSelect}>{content}</button>;
}

export default function HeaderAuth({ className = "", onBookDemo }) {
    const { user, loading, logout } = useAuth();
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [showEditModal, setShowEditModal] = useState(false);
    const dropdownRef = useRef(null);
    const buttonRef = useRef(null);
    const cartCount = useCartCount();
    const wishlistCount = useWishlistCount();

    useEffect(() => {
        function handleClickOutside(e) {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
                setOpen(false);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    const handleKeyDown = (e) => {
        if (e.key === "Escape" && open) {
            setOpen(false);
            buttonRef.current?.focus();
        }
    };

    const selectItem = (item) => {
        setOpen(false);
        if (item.action === "editProfile") setShowEditModal(true);
    };

    const handleLogout = async () => {
        setOpen(false);
        await logout();
        router.push("/");
        router.refresh();
    };

    if (loading) {
        return (
            <div className={`header-btn-col ${className}`.trim()}>
                <span className="btn btn-info-primary" style={{ opacity: 0.5 }}>...</span>
            </div>
        );
    }

    if (user) {
        const items = buildMenuItems(user.roles || [user.role], cartCount, wishlistCount);
        const isStatic = className.split(/\s+/).includes("for-mobile");
        const firstName = user.name.split(" ")[0];
        return (
            <div className={`header-btn-col ${className}`.trim()}>
                <div ref={dropdownRef} className={styles.wrap} onKeyDown={handleKeyDown}>
                    <button
                        ref={buttonRef}
                        type="button"
                        className="btn btn-info-primary"
                        onClick={() => setOpen((v) => !v)}
                        aria-haspopup="menu"
                        aria-expanded={open}
                        style={{ cursor: "pointer" }}
                    >
                        <i className="fa-solid fa-user me-1"></i> {firstName}
                        <i className={`fa-solid fa-chevron-down ms-2 ${styles.chevron} ${open ? styles.chevronOpen : ""}`}></i>
                    </button>
                    {open && (
                        <div role="menu" aria-label="Account" className={`${styles.panel} ${isStatic ? styles.panelStatic : ""}`.trim()}>
                            {items.map((item) => (
                                <MenuItem key={item.key} item={item} onSelect={() => selectItem(item)} />
                            ))}
                        </div>
                    )}
                </div>
                <button onClick={handleLogout} className="btn btn-primary btn-with-arrow">
                    LOGOUT <span><img src="/assets/images/btn-arrow.png" alt="" /></span>
                </button>
                {showEditModal && (
                    <PlayerEditModal onClose={() => setShowEditModal(false)} />
                )}
            </div>
        );
    }

    return (
        <div className={`header-btn-col ${className}`.trim()}>
            <Link href="/login" className="btn btn-info-primary">LOGIN</Link>
            <button onClick={onBookDemo} className="btn btn-primary btn-with-arrow">
                BOOK a Demo <span><img src="/assets/images/btn-arrow.png" alt="" /></span>
            </button>
        </div>
    );
}
