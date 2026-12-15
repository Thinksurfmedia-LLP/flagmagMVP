// Input validation for store products and categories. Pure CommonJS with
// relative requires only, so it runs under `node --test`.

const { normalizeAmount } = require("../payments/amount.js");
const { slugify } = require("./slug.js");

const MAX_IMAGES = 8;
const MAX_NAME = 120;
const MAX_SHORT = 200;
const MAX_DESCRIPTION = 5000;
const MAX_SUBTITLE = 120;
const MAX_HIGHLIGHT = 200;
const MAX_LONG_TEXT = 5000;
const MAX_TAGS = 10;
const MAX_TAG = 30;
const NEW_BADGE_MODES = ["auto", "on", "off"];
const MAX_VARIANTS = 50;
const MAX_VARIANT_LABEL = 40;
const MAX_SKU = 64;
const MAX_CATEGORY_NAME = 60;
const PRODUCT_STATUSES = ["draft", "active", "archived"];
const SOLD_OUT_POLICIES = ["stop", "backorder"];
const IMAGE_PREFIXES = ["/api/uploads/", "/assets/images/"];
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const fail = (error) => ({ ok: false, error });

/** Organization picker value: empty means unassigned (null); otherwise a 24-hex id, lowercased. */
function normalizeOrganization(raw) {
    if (raw === undefined || raw === null || raw === "") {
        return { ok: true, value: null };
    }
    if (typeof raw === "string" && OBJECT_ID_RE.test(raw)) {
        return { ok: true, value: raw.toLowerCase() };
    }
    return fail("Invalid organization");
}

function str(value) {
    return typeof value === "string" ? value.trim() : "";
}

const UNSAFE_PATH_RE = /\.\.|\\|%2e/i;

function isAllowedImage(url) {
    return (
        typeof url === "string"
        && !UNSAFE_PATH_RE.test(url)
        && IMAGE_PREFIXES.some((p) => url.startsWith(p) && url.length > p.length)
    );
}

function toInteger(value) {
    if (typeof value === "string" && value.trim() !== "") {
        value = Number(value);
    }
    return Number.isInteger(value) ? value : null;
}

function normalizeImages(raw) {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_IMAGES) {
        return fail(`Provide 1 to ${MAX_IMAGES} images`);
    }
    const images = raw.map(str);
    if (!images.every(isAllowedImage)) {
        return fail("Image URLs must start with /api/uploads/ or /assets/images/");
    }
    return { ok: true, value: images };
}

function normalizeVariant(raw, productName) {
    if (!raw || typeof raw !== "object") {
        return fail("Invalid variant");
    }
    const size = str(raw.size);
    const color = str(raw.color);
    const colorHex = str(raw.colorHex);
    if (size.length > MAX_VARIANT_LABEL || color.length > MAX_VARIANT_LABEL) {
        return fail(`Variant size and color must be ${MAX_VARIANT_LABEL} characters or fewer`);
    }
    if (colorHex && !HEX_COLOR_RE.test(colorHex)) {
        return fail("colorHex must be empty or #RRGGBB");
    }
    const stock = toInteger(raw.stock);
    if (stock === null || stock < 0) {
        return fail("Stock must be a whole number of 0 or more");
    }
    const id = str(raw._id);
    if (id && !OBJECT_ID_RE.test(id)) {
        return fail("Invalid variant id");
    }
    const hasOriginal = raw.stockOriginal !== undefined && raw.stockOriginal !== null && raw.stockOriginal !== "";
    const stockOriginal = hasOriginal ? toInteger(raw.stockOriginal) : null;
    if (hasOriginal && (stockOriginal === null || stockOriginal < 0)) {
        return fail("Invalid original stock");
    }
    const explicitSku = str(raw.sku);
    if (explicitSku.length > MAX_SKU) {
        return fail(`SKU is too long (max ${MAX_SKU} characters)`);
    }
    const sku = explicitSku
        || [productName, size, color].map((p) => slugify(p).toUpperCase()).filter(Boolean).join("-");
    return { ok: true, value: { _id: id, sku, size, color, colorHex, stock, stockOriginal } };
}

function normalizeVariants(raw, productName) {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_VARIANTS) {
        return fail(`Provide 1 to ${MAX_VARIANTS} variants`);
    }
    const variants = [];
    const seenCombos = new Set();
    const seenSkus = new Set();
    for (const item of raw) {
        const r = normalizeVariant(item, productName);
        if (!r.ok) {
            return r;
        }
        const v = r.value;
        const combo = `${v.size.toLowerCase()}\u0000${v.color.toLowerCase()}`;
        if (seenCombos.has(combo)) {
            const first = variants.find((x) => `${x.size.toLowerCase()}\u0000${x.color.toLowerCase()}` === combo);
            return fail(`Duplicate variant: ${[first.size, first.color].filter(Boolean).join(" / ") || "no options"}`);
        }
        if (seenSkus.has(v.sku.toLowerCase())) {
            return fail(`Duplicate SKU: ${v.sku}`);
        }
        seenCombos.add(combo);
        seenSkus.add(v.sku.toLowerCase());
        variants.push(v);
    }
    const isBlank = (v) => !v.size && !v.color;
    if (variants.length > 1 && variants.some(isBlank)) {
        return fail("A product without options can't be mixed with sized or coloured variants");
    }
    return { ok: true, value: variants };
}

function normalizeTags(raw) {
    if (raw === undefined || raw === null) {
        return { ok: true, value: [] };
    }
    if (!Array.isArray(raw)) {
        return fail("Tags must be a list");
    }
    const seen = new Set();
    const tags = [];
    for (const item of raw) {
        const tag = str(item);
        if (!tag || seen.has(tag.toLowerCase())) {
            continue;
        }
        if (tag.length > MAX_TAG) {
            return fail(`Each tag must be ${MAX_TAG} characters or fewer`);
        }
        seen.add(tag.toLowerCase());
        tags.push(tag);
    }
    if (tags.length > MAX_TAGS) {
        return fail(`Use at most ${MAX_TAGS} tags`);
    }
    return { ok: true, value: tags };
}

const COLOR_IMAGES_SHAPE_ERROR = "colorImages must be a list of colour photos";

function colorImageEntries(raw) {
    if (raw === undefined || raw === null) {
        return [];
    }
    if (Array.isArray(raw)) {
        const ok = raw.every((e) => e && typeof e === "object" && !Array.isArray(e));
        return ok ? raw.map((e) => [e.color, e.image]) : null;
    }
    return typeof raw === "object" ? Object.entries(raw) : null;
}

function normalizeColorImages(raw, variants, images) {
    const entries = colorImageEntries(raw);
    if (entries === null) {
        return fail(COLOR_IMAGES_SHAPE_ERROR);
    }
    const colorByLower = new Map();
    for (const v of variants) {
        if (v.color) {
            colorByLower.set(v.color.toLowerCase(), v.color);
        }
    }
    const byColor = new Map();
    for (const [key, value] of entries) {
        const color = colorByLower.get(str(key).toLowerCase());
        if (!color) {
            continue;
        }
        const url = str(value);
        if (!images.includes(url)) {
            return fail(`Colour photo for "${color}" must be one of the product images`);
        }
        byColor.set(color, url);
    }
    return { ok: true, value: [...byColor].map(([color, image]) => ({ color, image })) };
}

function normalizeTextFields(body) {
    const limits = [
        ["subtitle", MAX_SUBTITLE, "Subtitle"],
        ["highlight", MAX_HIGHLIGHT, "Highlight"],
        ["details", MAX_LONG_TEXT, "Details"],
        ["specsCare", MAX_LONG_TEXT, "Specs & care"],
    ];
    const value = {};
    for (const [field, max, label] of limits) {
        value[field] = str(body[field]);
        if (value[field].length > max) {
            return fail(`${label} must be ${max} characters or fewer`);
        }
    }
    return { ok: true, value };
}

function normalizePrices(body) {
    const price = normalizeAmount(body.price);
    if (!price.ok) {
        return fail(`Price: ${price.error}`);
    }
    let compareAtPrice = null;
    const hasCompare = body.compareAtPrice !== undefined && body.compareAtPrice !== null && body.compareAtPrice !== "";
    if (hasCompare) {
        const compare = normalizeAmount(body.compareAtPrice);
        if (!compare.ok) {
            return fail(`Compare-at price: ${compare.error}`);
        }
        compareAtPrice = compare.value > price.value ? compare.value : null;
    }
    return { ok: true, value: { price: price.value, compareAtPrice } };
}

/**
 * Validate and normalize an admin product body.
 * @param {unknown} body
 * @param {{isUpdate?: boolean}} [options] on update a missing status is left out so it is not reset
 * @returns {{ok: true, value: object} | {ok: false, error: string}}
 */
function normalizeProductInput(body, { isUpdate = false } = {}) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        return fail("Invalid product");
    }
    const name = str(body.name);
    if (!name || name.length > MAX_NAME) {
        return fail(`Name is required (max ${MAX_NAME} characters)`);
    }
    const category = str(body.category);
    if (!OBJECT_ID_RE.test(category)) {
        return fail("Invalid category");
    }
    const shortDescription = str(body.shortDescription);
    const description = str(body.description);
    if (shortDescription.length > MAX_SHORT) {
        return fail(`Short description must be ${MAX_SHORT} characters or fewer`);
    }
    if (description.length > MAX_DESCRIPTION) {
        return fail(`Description must be ${MAX_DESCRIPTION} characters or fewer`);
    }
    const noStatus = body.status === undefined || body.status === "";
    const status = noStatus && !isUpdate ? "draft" : body.status;
    if (!(noStatus && isUpdate) && !PRODUCT_STATUSES.includes(status)) {
        return fail("Invalid status");
    }
    const soldOutPolicy = body.soldOutPolicy === undefined || body.soldOutPolicy === "" ? "stop" : body.soldOutPolicy;
    if (!SOLD_OUT_POLICIES.includes(soldOutPolicy)) {
        return fail("Invalid sold-out setting");
    }

    const images = normalizeImages(body.images);
    if (!images.ok) {
        return images;
    }
    const prices = normalizePrices(body);
    if (!prices.ok) {
        return prices;
    }
    const variants = normalizeVariants(body.variants, name);
    if (!variants.ok) {
        return variants;
    }

    const text = normalizeTextFields(body);
    if (!text.ok) {
        return text;
    }
    const tags = normalizeTags(body.tags);
    if (!tags.ok) {
        return tags;
    }
    const newBadge = body.newBadge === undefined || body.newBadge === "" ? "auto" : body.newBadge;
    if (!NEW_BADGE_MODES.includes(newBadge)) {
        return fail("Invalid new badge setting");
    }
    const colorImages = normalizeColorImages(body.colorImages, variants.value, images.value);
    if (!colorImages.ok) {
        return colorImages;
    }
    const hasOrganization = Object.hasOwn(body, "organization");
    const organization = hasOrganization ? normalizeOrganization(body.organization) : { ok: true, value: null };
    if (!organization.ok) {
        return organization;
    }

    return {
        ok: true,
        value: {
            ...text.value,
            tags: tags.value,
            newBadge,
            colorImages: colorImages.value,
            name,
            category,
            shortDescription,
            description,
            images: images.value,
            price: prices.value.price,
            compareAtPrice: prices.value.compareAtPrice,
            variants: variants.value,
            soldOutPolicy,
            ...(noStatus && isUpdate ? {} : { status }),
            isFeatured: body.isFeatured === true,
            ...(hasOrganization ? { organization: organization.value } : {}),
        },
    };
}

/**
 * Validate and normalize an admin category body.
 * @param {unknown} body
 * @returns {{ok: true, value: {name: string, image: string, sortOrder: number}} | {ok: false, error: string}}
 */
function normalizeCategoryInput(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        return fail("Invalid category");
    }
    const name = str(body.name);
    if (!name || name.length > MAX_CATEGORY_NAME) {
        return fail(`Name is required (max ${MAX_CATEGORY_NAME} characters)`);
    }
    const image = str(body.image);
    if (image && !isAllowedImage(image)) {
        return fail("Image URL must start with /api/uploads/ or /assets/images/");
    }
    const sortOrder = body.sortOrder === undefined || body.sortOrder === "" ? 0 : toInteger(body.sortOrder);
    if (sortOrder === null) {
        return fail("Sort order must be a whole number");
    }
    return { ok: true, value: { name, image, sortOrder } };
}

module.exports = {
    normalizeProductInput,
    normalizeCategoryInput,
    MAX_IMAGES,
    MAX_NAME,
    MAX_SHORT,
    MAX_DESCRIPTION,
    PRODUCT_STATUSES,
    isAllowedImage,
};
