// Which organizations a signed-in user may MANAGE (create/edit/delete data in).
//
// requireAdmin() lets both site admins and organizers through; on its own it
// says nothing about WHICH organization an organizer may touch. Every route
// that acts on one organization's data must also check the target org with
// these helpers (via lib/orgAccess.js), or an organizer of one league could
// change or delete another league's data.
//
// Pure functions (no imports) so they can be unit-tested directly.

/** Marker meaning "every organization" (site admins). */
export const ALL_ORGANIZATIONS = "*";

function toIdList(value) {
    if (value == null || value === "") return [];
    return (Array.isArray(value) ? value : [value]).filter((v) => v != null && v !== "").map(String);
}

/**
 * @param {string[]} roles every role the user holds
 * @param {{ organization?: unknown, roleOrganizations?: Record<string, unknown> } | null} userDoc
 * @returns {typeof ALL_ORGANIZATIONS | Set<string>}
 */
export function managedOrganizationIds(roles, userDoc) {
    const roleList = Array.isArray(roles) ? roles : [];
    if (roleList.includes("admin")) return ALL_ORGANIZATIONS;
    if (!roleList.includes("organizer")) return new Set();

    const linked = toIdList(userDoc?.roleOrganizations?.organizer);
    // Older organizer accounts are linked only through their primary
    // organization. An organizer with explicit links is never widened by it
    // (their primary org may be one they only play in).
    if (linked.length === 0) return new Set(toIdList(userDoc?.organization));
    return new Set(linked);
}

/** @param {typeof ALL_ORGANIZATIONS | Set<string>} managed */
export function canManageOrganizationId(managed, organizationId) {
    if (managed === ALL_ORGANIZATIONS) return true;
    if (organizationId == null || organizationId === "") return false;
    return managed.has(String(organizationId));
}

const normName = (s) => String(s ?? "").trim().toLowerCase();

/**
 * Does an organization operate in this county? Venues belong to a county, and
 * an organization lists its operating counties in `locations` — by county id
 * and/or by state abbreviation + county name (older entries carry only names).
 * @param {Array<{ county?: unknown, countyName?: string, stateAbbr?: string }>} orgLocations
 * @param {{ countyId?: unknown, countyName?: string, stateAbbr?: string }} target
 */
export function orgCoversCounty(orgLocations, target) {
    if (!Array.isArray(orgLocations) || !target) return false;
    const countyId = target.countyId != null && target.countyId !== "" ? String(target.countyId) : null;
    const countyName = normName(target.countyName);
    const stateAbbr = normName(target.stateAbbr);
    return orgLocations.some((loc) => {
        if (countyId && loc?.county != null && String(loc.county) === countyId) return true;
        return Boolean(countyName && stateAbbr)
            && normName(loc?.countyName) === countyName
            && normName(loc?.stateAbbr) === stateAbbr;
    });
}

/** True when the user manages at least one of the given organizations. */
export function canManageAnyOf(managed, organizationIds) {
    if (managed === ALL_ORGANIZATIONS) return true;
    return (organizationIds || []).some((id) => canManageOrganizationId(managed, id));
}
