import mongoose from "mongoose";

const ShippingMethodSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 60 },
    type: { type: String, enum: ["ship", "pickup"], required: true },
    price: { type: Number, default: 0, min: 0, max: 1000 },
    minDays: { type: Number, default: 0, min: 0, max: 60 },
    maxDays: { type: Number, default: 0, min: 0, max: 60 },
    active: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
});

// Singleton document (key: "store"): product-page content, shipping, tax, gift wrap.
const StoreSettingsSchema = new mongoose.Schema(
    {
        key: { type: String, required: true, unique: true, default: "store" },
        refundPolicy: { type: String, default: "", maxlength: 5000 },
        sizeGuideText: { type: String, default: "", maxlength: 5000 },
        sizeGuideImage: { type: String, default: "", trim: true },
        shippingMethods: { type: [ShippingMethodSchema], default: [] },
        taxRates: { type: Map, of: Number, default: {} },
        giftWrap: {
            enabled: { type: Boolean, default: true },
            price: { type: Number, default: 5, min: 0, max: 100 },
        },
    },
    { timestamps: true }
);

export default mongoose.models.StoreSettings || mongoose.model("StoreSettings", StoreSettingsSchema);
