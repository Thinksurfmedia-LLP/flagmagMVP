// Resolves the `?organization=` query param, which callers send either as a
// Mongo ObjectId (24 hex chars) or as an organization slug (e.g. "xflagfootball").
// Pure CommonJS so it runs under `node --test`.

const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/i;

/**
 * Classifies a raw organization query value.
 * @returns {{ kind: "id", id: string } | { kind: "slug", slug: string } | { kind: "invalid" }}
 */
function parseOrganizationParam(raw) {
    if (typeof raw !== "string") return { kind: "invalid" };
    const value = raw.trim();
    if (OBJECT_ID_RE.test(value)) return { kind: "id", id: value };
    if (SLUG_RE.test(value)) return { kind: "slug", slug: value.toLowerCase() };
    return { kind: "invalid" };
}

module.exports = { parseOrganizationParam };
