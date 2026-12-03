const STORE_TIME_ZONE = "America/New_York";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const PICKUP_LABEL = "Pickup details will be emailed";

const storeDayFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone: STORE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});

// UTC-noon Date for a "YYYY-MM-DD" string (avoids DST drift).
function parseYmd(ymd) {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12));
}

function toYmd(date) {
    return date.toISOString().slice(0, 10);
}

function addBusinessDays(ymd, n) {
    const date = parseYmd(ymd);
    let remaining = n;
    while (remaining > 0) {
        date.setUTCDate(date.getUTCDate() + 1);
        const dow = date.getUTCDay();
        if (dow !== 0 && dow !== 6) remaining -= 1;
    }
    return toYmd(date);
}

function todayInStore(now) {
    return storeDayFormat.format(now);
}

function shortLabel(ymd) {
    const date = parseYmd(ymd);
    return `${WEEKDAYS[date.getUTCDay()]}, ${date.getUTCMonth() + 1}/${date.getUTCDate()}`;
}

function arrivalLabel(method, now) {
    if (method.type === "pickup") return PICKUP_LABEL;
    const today = todayInStore(now);
    const first = shortLabel(addBusinessDays(today, method.minDays));
    if (method.minDays === method.maxDays) return `Arrives ${first}`;
    return `Arrives ${first} – ${shortLabel(addBusinessDays(today, method.maxDays))}`;
}

module.exports = { addBusinessDays, todayInStore, arrivalLabel };
