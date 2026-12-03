// Pure review input validation/normalisation (buyer and admin).
const REVIEW_TOPICS = ["Fit", "Comfort", "Satisfaction", "Color", "Fabric Weight", "Material", "Purchase", "Quality", "Wearing"];
const FIT_OPTIONS = ["small", "true", "large"];
const MAX_TITLE = 120;
const MAX_BODY = 2000;
const MAX_AUTHOR = 80;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

const bad = (error) => ({ ok: false, error });
const str = (v) => (typeof v === "string" ? v.trim() : "");
const isBlank = (v) => v === undefined || v === null || v === "";

function normalizeReviewInput(body, { source } = {}) {
    const b = body && typeof body === "object" ? body : {};
    const rating = b.rating;
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return bad("Rating must be 1 to 5 stars");

    const text = str(b.body);
    if (!text) return bad("Review text is required");
    if (text.length > MAX_BODY) return bad("Review must be " + MAX_BODY + " characters or fewer");

    const title = str(b.title);
    if (title.length > MAX_TITLE) return bad("Title must be " + MAX_TITLE + " characters or fewer");

    const topics = isBlank(b.topics) ? [] : b.topics;
    if (!Array.isArray(topics) || topics.some((t) => !REVIEW_TOPICS.includes(t))) return bad("Unknown review topic");

    const comfort = isBlank(b.comfort) ? null : b.comfort;
    if (comfort !== null && ![1, 2, 3].includes(comfort)) return bad("Comfort must be 1, 2 or 3");

    const fit = isBlank(b.fit) ? null : b.fit;
    if (fit !== null && !FIT_OPTIONS.includes(fit)) return bad("Fit must be small, true or large");

    if (typeof b.recommend !== "boolean") return bad("Please say whether you'd recommend this product");

    const value = {
        rating,
        title,
        body: text,
        recommend: b.recommend,
        comfort,
        fit,
        topics: [...new Set(topics)],
    };

    if (source === "admin") {
        const authorName = str(b.authorName);
        if (!authorName) return bad("Author name is required");
        if (authorName.length > MAX_AUTHOR) return bad("Author name must be " + MAX_AUTHOR + " characters or fewer");
        value.authorName = authorName;
        if (!isBlank(b.reviewedAt)) {
            const when = new Date(b.reviewedAt);
            if (Number.isNaN(when.getTime())) return bad("Review date is invalid");
            const now = Date.now();
            if (when.getTime() > now + CLOCK_SKEW_MS) return bad("Review date cannot be in the future");
            value.reviewedAt = when.getTime() > now ? new Date(now) : when;
        }
    }
    return { ok: true, value };
}

module.exports = { normalizeReviewInput, REVIEW_TOPICS };
