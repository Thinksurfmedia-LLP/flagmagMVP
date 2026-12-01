"use client";

import { useCallback, useEffect, useState } from "react";
import AdminLayout from "@/components/AdminLayout";
import { useAuth } from "@/components/AuthProvider";
import { useToast } from "@/components/AdminToast";
import AdminPagination from "@/components/AdminPagination";
import ConfirmModal from "@/components/ConfirmModal";
import { TRASH_TYPES, pageAfterRestore, restoreConfirmMessage } from "@/lib/trashRules";

// Admin → Trash: deleted players, teams, games and leagues. Restoring a team or
// league also restores the games deleted with it (see lib/trashRules.js); the
// confirm text says so only for those types.

const TYPE_KEYS = Object.keys(TRASH_TYPES);

function formatDeletedAt(value) {
    if (!value) return "-";
    return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function TrashTable({ items, busyId, onRestore }) {
    return (
        <div className="free-agents-table-wrap">
            <div style={{ overflowX: "auto" }}>
                <table className="admin-table">
                    <thead>
                        <tr>
                            <th>Name</th>
                            <th>Deleted</th>
                            <th>Deleted by</th>
                            <th style={{ textAlign: "right" }}>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((item) => (
                            <tr key={item.id}>
                                <td>{item.name}</td>
                                <td>{formatDeletedAt(item.deletedAt)}</td>
                                <td>{item.deletedBy || "-"}</td>
                                <td style={{ textAlign: "right" }}>
                                    <button
                                        type="button"
                                        className="admin-btn admin-btn-ghost admin-btn-sm"
                                        onClick={() => onRestore(item)}
                                        disabled={busyId === item.id}
                                    >
                                        <i className="fa-solid fa-rotate-left" style={{ marginRight: 6 }}></i>
                                        Restore
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

function useTrashList(type, page, enabled) {
    const [state, setState] = useState({ items: [], pagination: null, loading: true, error: "" });

    const load = useCallback(async () => {
        setState((prev) => ({ ...prev, loading: true, error: "" }));
        try {
            const res = await fetch(`/api/admin/trash?type=${type}&page=${page}`, { cache: "no-store" });
            const data = await res.json().catch(() => null);
            if (!data?.success) throw new Error(data?.error || "Could not load the trash");
            setState({ items: data.data, pagination: data.pagination, loading: false, error: "" });
        } catch (error) {
            setState((prev) => ({ ...prev, loading: false, error: error.message }));
        }
    }, [type, page]);

    useEffect(() => {
        if (enabled) load();
    }, [enabled, load]);

    return { ...state, reload: load };
}

export default function AdminTrashPage() {
    const { user } = useAuth();
    const { showSuccess, showError } = useToast();
    const isAdmin = user?.role === "admin";
    const [type, setType] = useState(TYPE_KEYS[0]);
    const [page, setPage] = useState(1);
    const [target, setTarget] = useState(null);
    const [restoring, setRestoring] = useState(false);
    const { items, pagination, loading, error, reload } = useTrashList(type, page, isAdmin);

    const changeType = (next) => {
        setType(next);
        setPage(1);
    };

    const confirmRestore = async () => {
        if (!target) return;
        setRestoring(true);
        try {
            const res = await fetch("/api/admin/trash/restore", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ type, id: target.id }),
            });
            const data = await res.json().catch(() => null);
            if (!data?.success) throw new Error(data?.error || "Could not restore this item");
            const nextPage = pageAfterRestore(page, items.length);
            showSuccess(`Restored "${target.name}"`);
            setTarget(null);
            // Changing the page reloads the list through useTrashList.
            if (nextPage !== page) setPage(nextPage);
            else reload();
        } catch (err) {
            showError(err.message);
        } finally {
            setRestoring(false);
        }
    };

    if (!isAdmin) {
        return (
            <AdminLayout title="Trash">
                <div className="admin-empty">
                    <i className="fa-solid fa-lock"></i>
                    <p>Only admins can view the trash.</p>
                </div>
            </AdminLayout>
        );
    }

    return (
        <AdminLayout title="Trash">
            <div className="admin-tabs" role="tablist" aria-label="Trash type">
                {TYPE_KEYS.map((key) => (
                    <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={type === key}
                        className={`admin-tab${type === key ? " active" : ""}`}
                        onClick={() => changeType(key)}
                    >
                        {TRASH_TYPES[key].label}
                    </button>
                ))}
            </div>

            <div className="admin-card">
                {error && (
                    <div className="admin-alert admin-alert-error" role="alert">
                        <i className="fa-solid fa-exclamation-circle"></i> {error}
                    </div>
                )}

                {loading ? (
                    <div className="admin-loading">
                        <div className="admin-spinner"></div>
                        Loading trash...
                    </div>
                ) : items.length === 0 && !error ? (
                    <div className="admin-empty">
                        <i className="fa-solid fa-trash-can"></i>
                        <p>Nothing in the trash for {TRASH_TYPES[type].label.toLowerCase()}.</p>
                    </div>
                ) : items.length > 0 ? (
                    <>
                        <TrashTable items={items} busyId={restoring ? target?.id : null} onRestore={setTarget} />
                        <AdminPagination
                            currentPage={page}
                            totalPages={pagination?.totalPages || 1}
                            onPageChange={setPage}
                            totalItems={pagination?.total}
                            itemsPerPage={pagination?.pageSize}
                        />
                    </>
                ) : null}
            </div>

            <ConfirmModal
                open={Boolean(target)}
                title="Restore item"
                message={target ? restoreConfirmMessage(type, target.name) : ""}
                confirmLabel="Restore"
                confirmingLabel="Restoring..."
                danger={false}
                confirming={restoring}
                onConfirm={confirmRestore}
                onCancel={() => { if (!restoring) setTarget(null); }}
            />
        </AdminLayout>
    );
}
