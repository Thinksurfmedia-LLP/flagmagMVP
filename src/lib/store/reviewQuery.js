// Pure query building for the review list endpoints (no raw query values reach Mongo operators).
const { REVIEW_TOPICS } = require("./reviewInput.js");

const MAX_PAGE = 1000;
const HEX_ID_RE = /^[a-f0-9]{24}$/i;
const STATUSES = ["pending", "approved", "hidden"];
const SORTS = {
    newest: { reviewedAt: -1, _id: -1 },
    highest: { rating: -1, reviewedAt: -1, _id: -1 },
    lowest: { rating: 1, reviewedAt: -1, _id: -1 },
};

const toPage = (raw) => {
    const n = /^\d+$/.test(String(raw ?? "")) ? parseInt(raw, 10) : 1;
    return Math.min(Math.max(n, 1), MAX_PAGE);
};

/** @param {{star?:string,topic?:string,sort?:string,page?:string}} params raw query-string values */
function parsePublicQuery(params = {}) {
    const star = /^[1-5]$/.test(String(params.star ?? "")) ? Number(params.star) : null;
    const topic = REVIEW_TOPICS.includes(params.topic) ? params.topic : null;
    const sortKey = Object.hasOwn(SORTS, params.sort) ? params.sort : "newest";
    return { star, topic, sortKey, sort: SORTS[sortKey], page: toPage(params.page) };
}

function buildPublicFilter(productId, { star, topic }) {
    const filter = { product: productId, status: "approved" };
    if (star) filter.rating = star;
    if (topic) filter.topics = topic;
    return filter;
}

/** @returns {{ok:true,filter:object}|{ok:false,error:string}} */
function buildAdminFilter({ status, product } = {}) {
    const filter = {};
    if (status) {
        if (!STATUSES.includes(status)) return { ok: false, error: "Unknown status" };
        filter.status = status;
    }
    if (product) {
        if (!HEX_ID_RE.test(product)) return { ok: false, error: "Invalid product" };
        filter.product = product;
    }
    return { ok: true, filter };
}

module.exports = { parsePublicQuery, buildPublicFilter, buildAdminFilter, toPage, MAX_PAGE, STATUSES };
