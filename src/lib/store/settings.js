// Server-only helpers for the store settings singleton.
import dbConnect from "@/lib/dbConnect";
import StoreSettings from "@/models/StoreSettings";
import { DEFAULT_SHIPPING_METHODS } from "@/lib/store/settingsInput";

const SETTINGS_KEY = "store";
const HEX_ID_RE = /^[0-9a-f]{24}$/i;

const pickMethod = (m) => ({
    _id: String(m._id),
    name: m.name,
    type: m.type,
    price: m.price,
    minDays: m.minDays,
    maxDays: m.maxDays,
    active: m.active !== false,
    sortOrder: m.sortOrder || 0,
});

const pickMethods = (stored) => {
    if (!Array.isArray(stored) || stored.length === 0) return DEFAULT_SHIPPING_METHODS.map((m) => ({ ...m }));
    return stored.map(pickMethod).sort((a, b) => a.sortOrder - b.sortOrder);
};

const pickRates = (rates) => {
    const entries = rates instanceof Map ? [...rates.entries()] : Object.entries(rates || {});
    return Object.fromEntries(entries);
};

const pick = (doc) => ({
    refundPolicy: doc?.refundPolicy || "",
    sizeGuideText: doc?.sizeGuideText || "",
    sizeGuideImage: doc?.sizeGuideImage || "",
    shippingMethods: pickMethods(doc?.shippingMethods),
    taxRates: pickRates(doc?.taxRates),
    giftWrap: {
        enabled: doc?.giftWrap?.enabled ?? true,
        price: doc?.giftWrap?.price ?? 5,
    },
});

// Placeholder ids (e.g. "default-standard") are not ObjectIds: drop them so Mongoose assigns real ones.
const withRealIds = (methods) =>
    methods.map(({ _id, ...rest }) => (HEX_ID_RE.test(_id || "") ? { _id, ...rest } : rest));

export async function getStoreSettings() {
    await dbConnect();
    return pick(await StoreSettings.findOne({ key: SETTINGS_KEY }).lean());
}

// Only the keys present in `values` are $set, so a partial save leaves other sections intact.
export async function saveStoreSettings(values) {
    await dbConnect();
    const set = { ...values };
    if (set.shippingMethods) set.shippingMethods = withRealIds(set.shippingMethods);
    const doc = await StoreSettings.findOneAndUpdate(
        { key: SETTINGS_KEY },
        { $set: set, $setOnInsert: { key: SETTINGS_KEY } },
        { upsert: true, new: true, runValidators: true }
    ).lean();
    return pick(doc);
}
