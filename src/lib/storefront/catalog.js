// Storefront catalog: which FlagMag products a storefront may sell, how they are
// listed for buyers, and the admin curation/selection data. Server-only.
//
// Rule: an empty selection means nothing is sellable. Every productIds filter is
// applied even when the array is empty (`$in: []` matches nothing).
import mongoose from "mongoose";
import dbConnect from "@/lib/dbConnect";
import Product from "@/models/Product";
import ProductCategory from "@/models/ProductCategory";
import Organization from "@/models/Organization";
import Storefront from "@/models/Storefront";
import { buildCatalogFilter, parseCatalogQuery } from "@/lib/store/catalogQuery";
import {
    getFacetOptions,
    getProductBySlug,
    listCategoriesWithCounts,
    listProducts,
    listProductsBySlugs,
} from "@/lib/store/catalog";
import { getStoreSettings } from "@/lib/store/settings";
import { escapeRegex } from "@/lib/store/orderQuery";
import { MAX_SELECTION } from "@/lib/storefront/input";
import { StorefrontError } from "@/lib/storefront/errors";
import {
    absolutizeUrl,
    assetBase,
    featuredCompare,
    scopeFilter,
    toCategoryView,
    toStoreProduct,
} from "@/lib/storefront/shapes";
import { toIso } from "@/lib/storefront/ledger";

export const PAGE_SIZE = 12;
export const CURATION_PAGE_SIZE = 24;
const RELATED_LIMIT = 4;
const MAX_PAGE = 500;
const MAX_QUERY_TEXT = 100;
const NAME_COLLATION = { locale: "en", strength: 2 };
const HEX24_RE = /^[a-f0-9]{24}$/i;
const MATCH_NOTHING = { _id: { $in: [] } };

const { ObjectId } = mongoose.Types;

/** Converts an array of id strings (or ObjectIds) into ObjectIds. */
export function castIds(ids) {
    return (ids || []).map((id) => new ObjectId(String(id)));
}

/** Scope fragment for a storefront with its organization ids cast to ObjectIds. */
export function scopeQuery(sf) {
    return scopeFilter({ ...sf, allowedOrganizations: castIds(sf.allowedOrganizations) });
}

/** Stored selection entries in featured order (featured, sortOrder, addedAt). */
export function selectionEntries(sf) {
    return [...(sf.products || [])].sort(featuredCompare);
}

function entryMap(sf) {
    return new Map(selectionEntries(sf).map((entry) => [String(entry.product), entry]));
}

/**
 * Product ids the storefront may sell right now, in featured order: selected,
 * active, and in scope. An empty selection returns [] without a query.
 */
export async function sellableIds(sf) {
    const selected = selectionEntries(sf).map((entry) => String(entry.product));
    if (selected.length === 0) return [];
    await dbConnect();
    const rows = await Product.find({
        _id: { $in: castIds(selected) },
        status: "active",
        ...scopeQuery(sf),
    })
        .select("_id")
        .lean();
    const allowed = new Set(rows.map((row) => String(row._id)));
    return selected.filter((id) => allowed.has(id));
}

/** Reads one query-string value from URLSearchParams or a plain object. */
function rawParam(searchParams, key) {
    if (searchParams instanceof URLSearchParams) return searchParams.get(key);
    const value = searchParams ? searchParams[key] : undefined;
    const first = Array.isArray(value) ? value[0] : value;
    return typeof first === "string" ? first : null;
}

function parsePage(raw) {
    const n = Number(raw);
    return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_PAGE) : 1;
}

const numberOrNull = (value) => (value === undefined || value === null || value === "" ? null : Number(value));

/** `{_id, name, slug}` for a populated reference, or null when missing or unpopulated. */
function refView(doc) {
    if (!doc || typeof doc !== "object" || doc.name === undefined) return null;
    return { _id: String(doc._id), name: String(doc.name), slug: String(doc.slug || "") };
}

function toItemView(product, entries, base) {
    return toStoreProduct(product, entries.get(String(product._id)), base);
}

/** Orders products by their position in `ids` (featured order). */
function orderByIds(products, ids) {
    const rank = new Map(ids.map((id, index) => [id, index]));
    return [...products].sort((a, b) => rank.get(String(a._id)) - rank.get(String(b._id)));
}

async function resolveCategoryId(slug) {
    const category = await ProductCategory.findOne({ slug }).select("_id").lean();
    return category ? category._id : null;
}

function isFeaturedSort(searchParams) {
    const sort = rawParam(searchParams, "sort");
    return sort === null || sort === "featured";
}

/** Featured listing: filter the sellable ids, then page them in selection order. */
async function listFeatured(sf, query, ids) {
    let categoryId;
    if (query.category) {
        categoryId = await resolveCategoryId(query.category);
        if (!categoryId) return { items: [], total: 0, page: query.page, pageCount: 1 };
    }
    await dbConnect();
    const { filter, skip, limit } = buildCatalogFilter(query, { categoryId });
    filter._id = { $in: castIds(ids) };
    const matching = await Product.find(filter).select("_id").lean();
    const matchSet = new Set(matching.map((row) => String(row._id)));
    const ordered = ids.filter((id) => matchSet.has(id));
    const pageIds = ordered.slice(skip, skip + limit);
    const docs = await Product.find({ _id: { $in: castIds(pageIds) } })
        .populate("category", "name slug")
        .lean();
    const entries = entryMap(sf);
    const base = assetBase();
    const items = orderByIds(docs, pageIds).map((p) => toItemView(p, entries, base));
    return {
        items,
        total: ordered.length,
        page: query.page,
        pageCount: Math.max(1, Math.ceil(ordered.length / limit)),
    };
}

/** Buyer product listing (`GET /products`). Sellable products only. */
export async function listStorefrontProducts(sf, searchParams) {
    const query = parseCatalogQuery(searchParams);
    const ids = await sellableIds(sf);
    if (isFeaturedSort(searchParams)) return listFeatured(sf, query, ids);
    const result = await listProducts(query, { productIds: ids });
    const entries = entryMap(sf);
    const base = assetBase();
    return {
        items: result.items.map((p) => toItemView(p, entries, base)),
        total: result.total,
        page: result.page,
        pageCount: result.pageCount,
    };
}

/** Sellable products for a list of slugs (wishlist), in featured order. */
export async function getStorefrontProductsBySlugs(sf, slugs) {
    const ids = await sellableIds(sf);
    const docs = await listProductsBySlugs(slugs, { productIds: ids });
    const entries = entryMap(sf);
    const base = assetBase();
    return orderByIds(docs, ids).map((p) => toItemView(p, entries, base));
}

async function relatedProducts(sf, product, ids) {
    const categoryId = product.category?._id;
    if (!categoryId) return [];
    const docs = await Product.find({
        _id: { $in: castIds(ids), $ne: product._id },
        category: categoryId,
        status: "active",
    })
        .populate("category", "name slug")
        .lean();
    return orderByIds(docs, ids).slice(0, RELATED_LIMIT);
}

/** Product detail page data. Null unless the product is sellable by this storefront. */
export async function getStorefrontProduct(sf, slug) {
    const product = await getProductBySlug(slug);
    if (!product) return null;
    const ids = await sellableIds(sf);
    if (!ids.includes(String(product._id))) return null;
    const entries = entryMap(sf);
    const base = assetBase();
    const related = await relatedProducts(sf, product, ids);
    return {
        product: toItemView(product, entries, base),
        related: related.map((p) => toItemView(p, entries, base)),
    };
}

function toStoreSettings(settings, base) {
    return {
        refundPolicy: settings.refundPolicy,
        sizeGuideText: settings.sizeGuideText,
        sizeGuideImage: absolutizeUrl(settings.sizeGuideImage, base),
        shippingMethods: settings.shippingMethods
            .filter((m) => m.active)
            .map((m) => ({
                id: String(m._id),
                name: m.name,
                type: m.type,
                price: m.price,
                minDays: m.minDays,
                maxDays: m.maxDays,
            })),
        giftWrap: { enabled: settings.giftWrap.enabled, price: settings.giftWrap.price },
        couponsEnabled: false,
    };
}

/** Store meta for the buyer app: categories, facets and settings, over sellable products only. */
export async function getStorefrontMeta(sf) {
    const ids = await sellableIds(sf);
    const base = assetBase();
    const [categories, facets, settings] = await Promise.all([
        listCategoriesWithCounts({ productIds: ids }),
        getFacetOptions({ productIds: ids }),
        getStoreSettings(),
    ]);
    return {
        storefront: { name: sf.name, slug: sf.slug },
        categories: categories.map((c) => toCategoryView(c, base)),
        facets: {
            colors: facets.colors.map((c) => ({ name: c.name, hex: c.hex })),
            sizes: facets.sizes,
            maxPrice: facets.maxPrice,
        },
        settings: toStoreSettings(settings, base),
        selectedCount: ids.length,
    };
}

function organizationClause(raw) {
    if (raw === "none") return { organization: null };
    if (raw !== null && HEX24_RE.test(raw)) return { organization: new ObjectId(raw) };
    return null;
}

async function categoryClause(raw) {
    if (!raw) return null;
    const categoryId = await resolveCategoryId(raw.slice(0, MAX_QUERY_TEXT));
    return { category: categoryId || MATCH_NOTHING };
}

function selectedClause(raw, entries) {
    const ids = castIds(entries.map((entry) => String(entry.product)));
    if (raw === "yes") return { _id: { $in: ids } };
    if (raw === "no") return { _id: { $nin: ids } };
    return null;
}

function nameClause(raw) {
    const text = (raw || "").trim().slice(0, MAX_QUERY_TEXT);
    return text ? { name: { $regex: escapeRegex(text), $options: "i" } } : null;
}

async function curationClauses(searchParams, entries) {
    const category = await categoryClause(rawParam(searchParams, "category"));
    return [
        organizationClause(rawParam(searchParams, "organization")),
        nameClause(rawParam(searchParams, "q")),
        selectedClause(rawParam(searchParams, "selected"), entries),
        category,
    ].filter(Boolean);
}

function toCurationProduct(p, entry, base) {
    return {
        _id: String(p._id),
        name: String(p.name || ""),
        slug: String(p.slug || ""),
        image: absolutizeUrl(String(p.images?.[0] || ""), base),
        price: Number(p.price) || 0,
        compareAtPrice: numberOrNull(p.compareAtPrice),
        status: String(p.status || ""),
        totalStock: (p.variants || []).reduce((sum, v) => sum + (Number(v.stock) || 0), 0),
        organization: refView(p.organization),
        category: refView(p.category),
        selected: Boolean(entry),
        featured: entry?.featured === true,
        sortOrder: entry ? Number(entry.sortOrder) || 0 : null,
    };
}

/** Filter facets for the curation page, computed over in-scope active products. */
async function curationFilters(scoped) {
    const [orgRows, unassignedCount, categories] = await Promise.all([
        Product.aggregate([
            { $match: { ...scoped, organization: { $ne: null } } },
            { $group: { _id: "$organization", count: { $sum: 1 } } },
        ]),
        Product.countDocuments({ ...scoped, organization: null }),
        ProductCategory.find().sort({ name: 1 }).select("name slug").lean(),
    ]);
    const orgs = await Organization.find({ _id: { $in: orgRows.map((r) => r._id) } })
        .select("name slug")
        .lean();
    const orgById = new Map(orgs.map((o) => [String(o._id), o]));
    const organizations = orgRows
        .flatMap((row) => {
            const org = orgById.get(String(row._id));
            return org ? [{ _id: String(org._id), name: String(org.name || ""), slug: String(org.slug || ""), count: row.count }] : [];
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    return {
        organizations,
        unassignedCount,
        categories: categories.map((c) => ({ _id: String(c._id), name: c.name, slug: c.slug })),
    };
}

/** Admin curation list: every in-scope active product, selected or not. */
export async function getCurationCatalog(sf, searchParams) {
    await dbConnect();
    const page = parsePage(rawParam(searchParams, "page"));
    const entries = selectionEntries(sf);
    const scoped = { status: "active", $and: [scopeQuery(sf)] };
    const extra = await curationClauses(searchParams, entries);
    const filter = { ...scoped, $and: [...scoped.$and, ...extra] };
    const [total, rows, filters] = await Promise.all([
        Product.countDocuments(filter),
        Product.find(filter)
            .sort({ name: 1, _id: 1 })
            .collation(NAME_COLLATION)
            .skip((page - 1) * CURATION_PAGE_SIZE)
            .limit(CURATION_PAGE_SIZE)
            .populate("category", "name slug")
            .populate("organization", "name slug")
            .lean(),
        curationFilters(scoped),
    ]);
    const entryById = entryMap(sf);
    const base = assetBase();
    return {
        items: rows.map((p) => toCurationProduct(p, entryById.get(String(p._id)), base)),
        total,
        page,
        pageCount: Math.max(1, Math.ceil(total / CURATION_PAGE_SIZE)),
        filters,
    };
}

function toSelectionItem(entry, product, sellable, base) {
    const id = String(entry.product);
    return {
        productId: id,
        sortOrder: Number(entry.sortOrder) || 0,
        featured: entry.featured === true,
        addedAt: toIso(entry.addedAt) || "",
        product: product
            ? {
                name: String(product.name || ""),
                slug: String(product.slug || ""),
                image: absolutizeUrl(String(product.images?.[0] || ""), base),
                price: Number(product.price) || 0,
                status: String(product.status || ""),
            }
            : null,
        sellable: sellable.has(id),
    };
}

/** The storefront's stored selection with product details and sellable flags. */
export async function getSelectionData(sf) {
    const entries = selectionEntries(sf);
    await dbConnect();
    const [docs, sellable] = await Promise.all([
        Product.find({ _id: { $in: castIds(entries.map((e) => String(e.product))) } })
            .select("name slug images price status")
            .lean(),
        sellableIds(sf),
    ]);
    const productById = new Map(docs.map((p) => [String(p._id), p]));
    const sellableSet = new Set(sellable);
    const base = assetBase();
    return {
        version: Number(sf.selectionVersion) || 0,
        max: MAX_SELECTION,
        items: entries.map((entry) =>
            toSelectionItem(entry, productById.get(String(entry.product)), sellableSet, base)
        ),
    };
}

async function assertNewProductsValid(current, newIds) {
    if (newIds.length === 0) return;
    await dbConnect();
    const valid = await Product.find({
        _id: { $in: castIds(newIds) },
        status: "active",
        ...scopeQuery(current),
    })
        .select("_id")
        .lean();
    const validSet = new Set(valid.map((row) => String(row._id)));
    const productIds = newIds.filter((id) => !validSet.has(id));
    if (productIds.length > 0) {
        throw new StorefrontError("invalid_products", 400, "Some products can't be added to this store", { productIds });
    }
}

/**
 * Replaces the selection with `value.items` (already normalized). Only newly added
 * ids are validated; ids already stored are kept. Compare-and-swap on selectionVersion.
 */
export async function saveSelection(sf, value) {
    await dbConnect();
    const current = await Storefront.findById(sf._id).lean();
    if (!current) throw new StorefrontError("not_found", 404, "Storefront not found");
    const stored = new Map(selectionEntries(current).map((entry) => [String(entry.product), entry]));
    const newIds = value.items.map((item) => item.productId).filter((id) => !stored.has(id));
    await assertNewProductsValid(current, newIds);

    const now = new Date();
    const products = value.items.map((item) => ({
        product: item.productId,
        sortOrder: item.sortOrder,
        featured: item.featured,
        addedAt: stored.get(item.productId)?.addedAt || now,
    }));
    const updated = await Storefront.findOneAndUpdate(
        { _id: sf._id, selectionVersion: value.version },
        { $set: { products }, $inc: { selectionVersion: 1 } },
        { returnDocument: "after" }
    ).lean();
    if (!updated) {
        throw new StorefrontError("selection_conflict", 409, "Someone else changed the selection — reload");
    }
    return getSelectionData(updated);
}
