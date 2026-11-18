const zipcodes = require("zipcodes");

const STATE_CODES = new Set(("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY").split(" "));

const titleCase = (s) => s.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());

// 50 states + DC, sorted by name (zipcodes also lists Canadian provinces; filtered out here)
const US_STATES = Object.entries(zipcodes.states.full)
    .filter(([, code]) => STATE_CODES.has(code))
    .map(([name, code]) => ({ code, name: titleCase(name).replace(/ Of /g, " of ") }))
    .sort((a, b) => a.name.localeCompare(b.name));

const cityCache = new Map();

const normalizeCode = (code) => String(code || "").trim().toUpperCase();
const isUsState = (code) => STATE_CODES.has(normalizeCode(code));

function citiesForState(code) {
    const c = normalizeCode(code);
    if (!isUsState(c)) return [];
    if (!cityCache.has(c)) {
        const names = new Set((zipcodes.lookupByState(c) || []).map((z) => z.city).filter(Boolean));
        cityCache.set(c, [...names].sort((a, b) => a.localeCompare(b)));
    }
    return cityCache.get(c);
}

function normalizeZip(raw) {
    const m = /^(\d{5})(?:-\d{4})?$/.exec(String(raw ?? "").trim());
    return m ? m[1] : null;
}

function zipMatchesState(zip5, code) {
    const info = zipcodes.lookup(zip5);
    return Boolean(info) && info.state === normalizeCode(code);
}

module.exports = { US_STATES, isUsState, citiesForState, normalizeZip, zipMatchesState };
