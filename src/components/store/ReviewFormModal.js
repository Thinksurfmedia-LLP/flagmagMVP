"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { REVIEW_TOPICS } from "@/lib/store/reviewInput";

const TITLE_ID = "review-form-title";
const SUCCESS_TEXT = "Thanks — your review will appear after approval.";
const FTC_NOTE = "Only enter genuine customer feedback (US FTC rule on fake reviews, 2024).";
const MAX_TITLE = 120;
const MAX_BODY = 2000;
const STARS = [1, 2, 3, 4, 5];
const COMFORT = [[1, "Uncomfortable"], [2, "Average"], [3, "Very Comfortable"]];
const FIT = [["small", "Too small"], ["true", "True to size"], ["large", "Too large"]];
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href]';

const FIELD_STYLE = { color: "#fff", border: 0, padding: 0, margin: "0 0 14px" };
const LEGEND_STYLE = { fontSize: 14, color: "rgba(255,255,255,0.7)", marginBottom: 6, float: "none", width: "auto" };
const OPTION_STYLE = { color: "#fff", marginRight: 14, display: "inline-flex", alignItems: "center", gap: 6, fontSize: 14 };

function Radios({ legend, name, options, value, onChange }) {
    return (
        <fieldset style={FIELD_STYLE}>
            <legend style={LEGEND_STYLE}>{legend}</legend>
            {options.map(([val, text]) => (
                <label key={String(val)} style={OPTION_STYLE}>
                    <input type="radio" name={name} checked={value === val} onChange={() => onChange(val)} /> {text}
                </label>
            ))}
        </fieldset>
    );
}

/**
 * Buyer review form. Mount only while open; Esc, close or backdrop dismisses.
 * @param {{ slug: string, onClose: () => void, onSubmitted: (message: string) => void }} props
 */
export default function ReviewFormModal({ slug, onClose, onSubmitted }) {
    const dialogRef = useRef(null);
    const closeRef = useRef(null);
    const [rating, setRating] = useState(0);
    const [recommend, setRecommend] = useState(null);
    const [comfort, setComfort] = useState(null);
    const [fit, setFit] = useState(null);
    const [topics, setTopics] = useState([]);
    const [title, setTitle] = useState("");
    const [body, setBody] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);

    const canSubmit = rating > 0 && recommend !== null && body.trim().length > 0 && !busy;
    const ratingOptions = useMemo(() => STARS.map((n) => [n, `${n} ${n === 1 ? "star" : "stars"}`]), []);

    useEffect(() => {
        const previous = document.activeElement;
        const { overflow } = document.body.style;
        document.body.style.overflow = "hidden";
        closeRef.current?.focus();
        return () => {
            document.body.style.overflow = overflow;
            if (previous instanceof HTMLElement) previous.focus();
        };
    }, []);

    const onKeyDown = (event) => {
        if (event.key === "Escape") {
            event.preventDefault();
            onClose();
            return;
        }
        if (event.key !== "Tab" || !dialogRef.current) return;
        const nodes = [...dialogRef.current.querySelectorAll(FOCUSABLE)];
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    };

    const toggleTopic = (topic) =>
        setTopics((prev) => (prev.includes(topic) ? prev.filter((t) => t !== topic) : [...prev, topic]));

    const submit = async (event) => {
        event.preventDefault();
        if (!canSubmit) return;
        setBusy(true);
        setError("");
        try {
            const res = await fetch(`/api/store/products/${encodeURIComponent(slug)}/reviews`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ rating, recommend, comfort, fit, topics, title: title.trim(), body: body.trim() }),
            });
            const json = await res.json().catch(() => null);
            if (!res.ok || !json || !json.success) {
                setError((json && json.error) || "Could not submit your review");
                return;
            }
            onSubmitted(SUCCESS_TEXT);
            onClose();
        } catch {
            setError("Could not submit your review");
        } finally {
            setBusy(false);
        }
    };

    return createPortal(
        <div className="book-demo-overlay" onClick={(e) => e.target === e.currentTarget && onClose()} onKeyDown={onKeyDown}>
            <div ref={dialogRef} className="book-demo-modal" role="dialog" aria-modal="true" aria-labelledby={TITLE_ID}
                tabIndex={-1} style={{ maxWidth: 640, maxHeight: "90vh", overflowY: "auto", outline: "none" }}>
                <button ref={closeRef} type="button" className="book-demo-close" onClick={onClose} aria-label="Close">
                    <i className="fa-solid fa-xmark"></i>
                </button>
                <div className="book-demo-header">
                    <h3 id={TITLE_ID}>Write a Review</h3>
                </div>
                <form onSubmit={submit} noValidate>
                    <Radios legend="Your rating" name="review-rating" options={ratingOptions} value={rating} onChange={setRating} />
                    <Radios legend="Would you recommend this product?" name="review-recommend"
                        options={[[true, "Yes"], [false, "No"]]} value={recommend} onChange={setRecommend} />
                    <Radios legend="Comfort (optional)" name="review-comfort" options={COMFORT} value={comfort} onChange={setComfort} />
                    <Radios legend="Fit (optional)" name="review-fit" options={FIT} value={fit} onChange={setFit} />
                    <fieldset style={FIELD_STYLE}>
                        <legend style={LEGEND_STYLE}>Topics (optional)</legend>
                        {REVIEW_TOPICS.map((topic) => (
                            <label key={topic} style={OPTION_STYLE}>
                                <input type="checkbox" checked={topics.includes(topic)} onChange={() => toggleTopic(topic)} /> {topic}
                            </label>
                        ))}
                    </fieldset>
                    <div className="form-group mb-3">
                        <label htmlFor="review-title" style={{ color: "#fff" }}>Title (optional)</label>
                        <input id="review-title" className="form-control" value={title} maxLength={MAX_TITLE}
                            onChange={(e) => setTitle(e.target.value)} />
                    </div>
                    <div className="form-group mb-3">
                        <label htmlFor="review-body" style={{ color: "#fff" }}>Your review</label>
                        <textarea id="review-body" className="form-control" rows={5} value={body} maxLength={MAX_BODY}
                            onChange={(e) => setBody(e.target.value)} />
                    </div>
                    <p style={{ color: "rgba(255,255,255,0.6)", fontSize: 12 }}>{FTC_NOTE}</p>
                    {error && <p role="alert" style={{ color: "#FF1E00" }}>{error}</p>}
                    <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
                        {busy ? "Submitting..." : "Submit review"}
                    </button>
                </form>
            </div>
        </div>,
        document.body
    );
}
