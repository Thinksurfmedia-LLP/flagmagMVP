"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import StarRating from "@/components/store/StarRating";
import ReviewFormModal from "@/components/store/ReviewFormModal";
import { REVIEW_TOPICS } from "@/lib/store/reviewInput";
import { markerPercent, markerOffset } from "@/lib/store/reviewSummary";

const STAR_ROWS = [5, 4, 3, 2, 1];
const COMFORT_LABELS = ["Uncomfortable", "Average", "Very Comfortable"];
const FIT_LABELS = ["Too small", "true to Size", "Too Large"];
const SORTS = [
    { label: "Most Relevant", value: "newest" },
    { label: "Most Recent", value: "newest" },
    { label: "Highest Rated", value: "highest" },
    { label: "Lowest Rated", value: "lowest" },
];
const NOT_ELIGIBLE = "Only customers who bought this item can review it.";
const ALREADY_REVIEWED = "You've reviewed this product";
const NO_REVIEWS = "No reviews yet";
const NO_RATINGS_LABEL = "No ratings yet";
const NO_MATCHES = "No reviews match your filters.";
const LOAD_ERROR = "Could not load reviews";
const INERT_STYLE = { opacity: 0.5, cursor: "default" };
const ACTIVE_TAG_STYLE = { backgroundColor: "#FF1E00" };
const MARKER_STYLE = { position: "absolute", top: 0, transform: "translateX(-50%)", pointerEvents: "none", zIndex: 1 };
const EMPTY_SUMMARY = { count: 0, avg: 0, recommendPct: 0, histogram: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }, comfortAvg: null, fitAvg: null };

const dateFormat = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric" });
const formatDate = (value) => {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? "" : dateFormat.format(d);
};

/** Centers (px from the group's left edge) of the template's three point markers. */
const measurePoints = (group) => {
    const left = group.getBoundingClientRect().left;
    return [...group.querySelectorAll(".form-check label img")].map((img) => {
        const box = img.getBoundingClientRect();
        return box.left + box.width / 2 - left;
    });
};

/** Comfort / Fit scale: the template's three points plus a marker at the average. */
function Scale({ title, name, labels, average }) {
    const groupRef = useRef(null);
    const [points, setPoints] = useState(null);
    const percent = markerPercent(average);

    // The points sit at the label centers (uneven widths), so place the marker between the measured points.
    useEffect(() => {
        const group = groupRef.current;
        if (!group || percent === null) return undefined;
        // ResizeObserver reports every observed element once on observe, so this also takes the first measurement.
        const observer = new ResizeObserver(() => setPoints(measurePoints(group)));
        observer.observe(group);
        group.querySelectorAll(".form-check").forEach((el) => observer.observe(el));
        return () => observer.disconnect();
    }, [percent]);

    const offset = markerOffset(average, points);
    const left = offset === null ? `${percent}%` : `${offset}px`;
    return (
        <div className="comfort-area">
            <h6>{title}</h6>
            <div className="form-group" ref={groupRef}>
                {labels.map((text, i) => (
                    <div className="form-check" key={text}>
                        <input className="" type="radio" name={name} id={`${name}${i + 1}`} disabled />
                        <label htmlFor={`${name}${i + 1}`}>
                            {/* Template point marker (hidden until checked); the live average marker is drawn below. */}
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src="/assets/images/icon-circle.png" alt="" />
                            <span>{text}</span>
                        </label>
                    </div>
                ))}
                {percent !== null && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src="/assets/images/icon-circle.png" alt="" data-testid={`${name}-marker`}
                        style={{ ...MARKER_STYLE, left }} />
                )}
            </div>
        </div>
    );
}

function Toggle({ active, onClick, children }) {
    return (
        <a href="#" role="button" aria-pressed={active} style={active ? ACTIVE_TAG_STYLE : undefined}
            onClick={(e) => { e.preventDefault(); onClick(); }}>
            {children}
        </a>
    );
}

function Pagination({ page, pageCount, onPage }) {
    if (pageCount <= 1) return null;
    return (
        <nav className="d-flex gap-2 justify-content-center mt-4" aria-label="Review pages">
            <button type="button" className="btn btn-primary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
                <button key={n} type="button" className="btn btn-primary" disabled={n === page}
                    aria-current={n === page ? "page" : undefined} onClick={() => onPage(n)}>{n}</button>
            ))}
            <button type="button" className="btn btn-primary" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>Next</button>
        </nav>
    );
}

function AdminReviewLink({ productId }) {
    return <div><Link href={`/admin/store/reviews?add=${productId}`}>Add a review as admin</Link></div>;
}

function WriteReview({ slug, productId, viewer, onOpen }) {
    if (!viewer.loggedIn) {
        return <Link href={`/login?redirect=/store/${slug}`} className="btn btn-primary">Write a Review</Link>;
    }
    if (viewer.alreadyReviewed) {
        return <button type="button" className="btn btn-primary" disabled>{ALREADY_REVIEWED}</button>;
    }
    if (!viewer.eligible) {
        return (
            <>
                <button type="button" className="btn btn-primary" disabled title={NOT_ELIGIBLE}>Write a Review</button>
                <div><small>{NOT_ELIGIBLE}</small></div>
                {viewer.isAdmin && productId && <AdminReviewLink productId={productId} />}
            </>
        );
    }
    return <button type="button" className="btn btn-primary" onClick={onOpen}>Write a Review</button>;
}

/** Live reviews block (template markup, fed by the reviews API). */
export default function ProductReviews({ slug, productId = "" }) {
    const [summary, setSummary] = useState(EMPTY_SUMMARY);
    const [items, setItems] = useState([]);
    const [viewer, setViewer] = useState({ loggedIn: false, eligible: false, alreadyReviewed: false, isAdmin: false, displayName: "" });
    const [meta, setMeta] = useState({ total: 0, page: 1, pageCount: 1 });
    const [topic, setTopic] = useState("");
    const [star, setStar] = useState(0);
    const [sortLabel, setSortLabel] = useState(SORTS[0].label);
    const [page, setPage] = useState(1);
    const [search, setSearch] = useState("");
    const [error, setError] = useState("");
    const [showForm, setShowForm] = useState(false);
    const [notice, setNotice] = useState("");

    const sort = (SORTS.find((s) => s.label === sortLabel) || SORTS[0]).value;

    useEffect(() => {
        const controller = new AbortController();
        const params = new URLSearchParams({ sort, page: String(page) });
        if (topic) params.set("topic", topic);
        if (star) params.set("star", String(star));
        fetch(`/api/store/products/${encodeURIComponent(slug)}/reviews?${params}`, { signal: controller.signal })
            .then((res) => res.json().then((json) => ({ res, json })))
            .then(({ res, json }) => {
                if (!res.ok || !json.success) throw new Error(json.error || LOAD_ERROR);
                setSummary(json.data.summary);
                setItems(json.data.items);
                setViewer(json.data.viewer);
                setMeta(json.meta);
                setError("");
            })
            .catch((err) => {
                if (err.name !== "AbortError") setError(LOAD_ERROR);
            });
        return () => controller.abort();
    }, [slug, topic, star, sort, page]);

    const changeFilter = (setter, current, value) => {
        setter(current === value ? (typeof value === "number" ? 0 : "") : value);
        setPage(1);
    };

    const needle = search.trim().toLowerCase();
    const visible = needle
        ? items.filter((r) => `${r.title || ""} ${r.body} ${r.authorName}`.toLowerCase().includes(needle))
        : items;
    const hasReviews = summary.count > 0;

    return (
        <div className="row review-main">
            <div className="col-12 text-center">
                <h2>Reviews</h2>
            </div>
            <div className="col-md-6">
                <div className="rating-part">
                    <div className="left">
                        {hasReviews ? <h3>{summary.avg.toFixed(1)}</h3> : <h3>{NO_REVIEWS}</h3>}
                        <StarRating value={hasReviews ? summary.avg : 0} label={hasReviews ? undefined : NO_RATINGS_LABEL} />
                        <p>Recommended : {summary.recommendPct}%</p>
                    </div>
                    <div className="right">
                        {STAR_ROWS.map((n) => {
                            const count = summary.histogram[n] || 0;
                            const width = hasReviews ? Math.round((count / summary.count) * 100) : 0;
                            return (
                                <div className="item" key={n}>
                                    <span>{n}</span>
                                    <i className="fa-solid fa-star"></i>
                                    <div className="progress">
                                        <div className="progress-bar" role="progressbar" style={{ width: `${width}%` }} aria-valuenow={width} aria-valuemin="0" aria-valuemax="100"></div>
                                    </div>
                                    <span>{count}</span>
                                </div>
                            );
                        })}

                        <p>{summary.count} {summary.count === 1 ? "Rating" : "Ratings"}</p>
                    </div>
                </div>
            </div>
            <div className="col-md-6">
                <div className="comfort-area-wrap">
                    <Scale title="Comfort" name="Comfort" labels={COMFORT_LABELS} average={summary.comfortAvg} />
                    <Scale title="fit" name="fit" labels={FIT_LABELS} average={summary.fitAvg} />
                </div>
            </div>
            <div className="col-12 text-center mt-5">
                <WriteReview slug={slug} productId={productId} viewer={viewer} onOpen={() => setShowForm(true)} />
                {notice && <p role="status" className="mt-3">{notice}</p>}
            </div>

            <div className="col-12 search-review">
                <div className="input-group">
                    <input type="text" className="form-control" placeholder="Search reviews..." aria-label="Search reviews"
                        value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
                <ul className="tag">
                    {REVIEW_TOPICS.map((t) => (
                        <li key={t}><Toggle active={topic === t} onClick={() => changeFilter(setTopic, topic, t)}>{t}</Toggle></li>
                    ))}
                </ul>
                <div className="filter-area">
                    <div className="left">
                        <h5>Filter by star rating</h5>
                        <ul className="tag">
                            {STAR_ROWS.map((n) => (
                                <li key={n}>
                                    <Toggle active={star === n} onClick={() => changeFilter(setStar, star, n)}>
                                        {n} <i className="fa-solid fa-star"></i>
                                    </Toggle>
                                </li>
                            ))}
                        </ul>
                    </div>
                    <div className="right">
                        <h5>Sort by</h5>
                        <div className="dropdown">
                            <button className="dropdown-toggle" type="button" id="sort-filter" data-bs-toggle="dropdown" aria-expanded="false">
                                {sortLabel}
                            </button>
                            <ul className="dropdown-menu" aria-labelledby="sort-filter">
                                {SORTS.map((s) => (
                                    <li key={s.label}>
                                        <a className="dropdown-item" href="#"
                                            onClick={(e) => { e.preventDefault(); setSortLabel(s.label); setPage(1); }}>
                                            {s.label}
                                        </a>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>
                </div>

                <div className="review-list-wrap">
                    {error && <p role="alert">{error}</p>}
                    {!error && visible.length === 0 && <p>{hasReviews ? NO_MATCHES : NO_REVIEWS}</p>}
                    {visible.map((r) => (
                        <div className="review-box" key={r._id}>
                            {r.title && <h4>{r.title}</h4>}
                            <h6>{r.authorName} | {formatDate(r.reviewedAt)}</h6>
                            <StarRating value={r.rating} />
                            {r.verified && <small className="d-block mb-2">Verified buyer</small>}
                            <p>{r.body}</p>
                            <div className="info" style={INERT_STYLE}>
                                <h6>Helpful</h6>
                                <div className="form-check" title="Coming soon">
                                    <input type="radio" name={`Helpful-${r._id}`} id={`h1-${r._id}`} disabled aria-disabled="true" title="Coming soon" />
                                    <label htmlFor={`h1-${r._id}`}><i className="fa-regular fa-thumbs-up"></i>0</label>
                                </div>
                                <div className="form-check" title="Coming soon">
                                    <input type="radio" name={`Helpful-${r._id}`} id={`h2-${r._id}`} disabled aria-disabled="true" title="Coming soon" />
                                    <label htmlFor={`h2-${r._id}`}><i className="fa-regular fa-thumbs-down"></i>0</label>
                                </div>
                            </div>
                        </div>
                    ))}
                    <Pagination page={meta.page} pageCount={meta.pageCount} onPage={setPage} />
                </div>
            </div>

            <div className="col-12 banner-area">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/assets/images/product-banner1.jpg" alt="" />
                <div className="content-area">
                    <h3>Great design and fit</h3>
                    <p>“It&apos;s incredibly lightweight and breathable, perfect for high intensity training. The fabric dries fast, stays comfortable, and never feels clingy.”</p>
                </div>
            </div>

            {showForm && (
                <ReviewFormModal slug={slug} displayName={viewer.displayName} onClose={() => setShowForm(false)}
                    onSubmitted={(message) => {
                        setNotice(message);
                        setViewer((v) => ({ ...v, alreadyReviewed: true }));
                    }} />
            )}
        </div>
    );
}
