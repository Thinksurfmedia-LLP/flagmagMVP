const STORE_TZ = "America/New_York";
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const offsetFormat = new Intl.DateTimeFormat("en-US", { timeZone: STORE_TZ, timeZoneName: "shortOffset" });
const dateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: STORE_TZ, year: "numeric", month: "2-digit", day: "2-digit" });

// UTC offset of the store zone at an instant, in minutes (EST -300, EDT -240).
function nyOffsetMinutes(date) {
    const part = offsetFormat.formatToParts(date).find((p) => p.type === "timeZoneName")?.value || "GMT";
    const m = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(part);
    if (!m || !m[1]) return 0;
    const minutes = Number(m[2]) * 60 + Number(m[3] || 0);
    return m[1] === "-" ? -minutes : minutes;
}

// Wall-clock time in New York -> ISO instant. Guess with the offset at local noon, then
// re-read the offset at the guessed instant so DST change days resolve correctly.
function nyWallToIso(ymd, h, mi, s, ms) {
    const m = DATE_RE.exec(String(ymd ?? ""));
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const noon = new Date(Date.UTC(y, mo - 1, d, 12));
    if (Number.isNaN(noon.getTime()) || noon.getUTCDate() !== d) return null;
    const wallMs = Date.UTC(y, mo - 1, d, h, mi, s, ms);
    const guess = new Date(wallMs - nyOffsetMinutes(noon) * 60000);
    return new Date(wallMs - nyOffsetMinutes(guess) * 60000).toISOString();
}

/** "2026-12-01" -> ISO of that date at 00:00 New York time, or null. */
function nyStartOfDayIso(ymd) {
    return nyWallToIso(ymd, 0, 0, 0, 0);
}

/** "2026-07-04" -> ISO of that date at 23:59:59.999 New York time, or null. */
function nyEndOfDayIso(ymd) {
    return nyWallToIso(ymd, 23, 59, 59, 999);
}

/** ISO instant -> New York calendar date "YYYY-MM-DD", or "" when empty/invalid. */
function nyDateOf(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : dateFormat.format(d);
}

const HALF_DAY_MS = 12 * 60 * 60 * 1000;

/** Review date "YYYY-MM-DD" -> ISO of noon New York, capped at `now` so today is never in the future. */
function reviewDateIso(ymd, now = new Date()) {
    const start = nyStartOfDayIso(ymd);
    if (!start) return null;
    const noon = Date.parse(start) + HALF_DAY_MS;
    return new Date(Math.min(noon, now.getTime())).toISOString();
}

module.exports = { nyStartOfDayIso, nyEndOfDayIso, nyDateOf, reviewDateIso };
