const { toCents, fromCents } = require("./money.js");

const CODE_RE = /^[A-Z0-9-]{3,30}$/;

function normalizeCode(raw) {
    return String(raw ?? "").trim().toUpperCase();
}

function checkCoupon(coupon, { subtotal, now }) {
    if (!coupon) return { ok: false, reason: "not_found" };
    if (coupon.active === false) return { ok: false, reason: "inactive" };
    if (coupon.startsAt && now < new Date(coupon.startsAt)) return { ok: false, reason: "not_started" };
    if (coupon.endsAt && now > new Date(coupon.endsAt)) return { ok: false, reason: "expired" };
    if (toCents(subtotal) < toCents(coupon.minSubtotal || 0)) return { ok: false, reason: "min_subtotal" };
    if (coupon.maxUses != null && (coupon.usedCount || 0) >= coupon.maxUses) return { ok: false, reason: "used_up" };
    return { ok: true };
}

function couponMessage(reason, coupon) {
    switch (reason) {
        case "not_found": return "Coupon code not found";
        case "inactive": return "This coupon is no longer active";
        case "not_started": return "This coupon isn't active yet";
        case "expired": return "This coupon has expired";
        case "min_subtotal": return `This coupon needs a $${fromCents(toCents(coupon?.minSubtotal || 0)).toFixed(2)} subtotal`;
        case "used_up": return "This coupon has been fully used";
        default: return "This coupon can't be applied";
    }
}

// Returns { ok: true, date } (date null when empty) or { ok: false } for an invalid value.
function parseDate(v) {
    if (v == null || v === "") return { ok: true, date: null };
    const d = v instanceof Date ? v : new Date(v);
    return Number.isNaN(d.getTime()) ? { ok: false } : { ok: true, date: d };
}

function normalizeCouponInput(body) {
    const b = body || {};
    const code = normalizeCode(b.code);
    if (!CODE_RE.test(code)) return { ok: false, error: "Code must be 3-30 characters: letters, numbers, hyphens" };

    if (b.type !== "percent" && b.type !== "fixed") return { ok: false, error: "Type must be percent or fixed" };
    const value = Number(b.value);
    if (b.value === "" || b.value == null || !Number.isFinite(value)) return { ok: false, error: "Value must be a number" };
    if (b.type === "percent" && (value <= 0 || value > 100)) return { ok: false, error: "Percent must be between 0 and 100" };
    if (b.type === "fixed" && toCents(value) <= 0) return { ok: false, error: "Fixed amount must be greater than 0" };

    const minRaw = b.minSubtotal == null || b.minSubtotal === "" ? 0 : Number(b.minSubtotal);
    if (!Number.isFinite(minRaw) || minRaw < 0) return { ok: false, error: "Minimum subtotal must be 0 or more" };

    const starts = parseDate(b.startsAt);
    const ends = parseDate(b.endsAt);
    if (!starts.ok) return { ok: false, error: "Start date is invalid" };
    if (!ends.ok) return { ok: false, error: "End date is invalid" };
    if (starts.date && ends.date && ends.date < starts.date) return { ok: false, error: "End date must be after the start date" };

    let maxUses = null;
    if (b.maxUses != null && b.maxUses !== "") {
        maxUses = Number(b.maxUses);
        if (!Number.isInteger(maxUses) || maxUses < 1) return { ok: false, error: "Max uses must be a positive whole number" };
    }

    return {
        ok: true,
        value: {
            code,
            type: b.type,
            value: b.type === "fixed" ? fromCents(toCents(value)) : Math.round(value * 100) / 100,
            minSubtotal: fromCents(toCents(minRaw)),
            startsAt: starts.date,
            endsAt: ends.date,
            maxUses,
            active: b.active === undefined ? true : Boolean(b.active),
        },
    };
}

module.exports = { normalizeCode, checkCoupon, couponMessage, normalizeCouponInput };
