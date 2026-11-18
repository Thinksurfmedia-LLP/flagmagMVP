const zipcodes = require("zipcodes");

const { US_STATES, isUsState } = require("./usStates.js");

const cityCache = new Map();

const normalizeCode = (code) => String(code || "").trim().toUpperCase();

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
