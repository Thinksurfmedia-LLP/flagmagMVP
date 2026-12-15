import mongoose from "mongoose";

const { ObjectId } = mongoose.Schema.Types;

const SelectedProductSchema = new mongoose.Schema(
    {
        product: { type: ObjectId, ref: "Product", required: true },
        sortOrder: { type: Number, default: 0 },
        featured: { type: Boolean, default: false },
        addedAt: { type: Date, default: Date.now },
    },
    { _id: false }
);

const StorefrontSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true, maxlength: 80 },
        slug: { type: String, required: true, trim: true, lowercase: true, unique: true },
        active: { type: Boolean, default: true },
        apiKeyPrefix: { type: String, required: true, unique: true }, // 8 lowercase hex
        apiKeyHash: { type: String, required: true }, // sha256 hex; plaintext never stored
        keyRotatedAt: { type: Date, default: Date.now },
        previousApiKeyPrefix: { type: String, default: "", index: true }, // old key, valid until previousKeyExpiresAt
        previousApiKeyHash: { type: String, default: "" },
        previousKeyExpiresAt: { type: Date, default: null },
        allowedOrganizations: { type: [{ type: ObjectId, ref: "Organization" }], default: [] },
        includeUnassignedProducts: { type: Boolean, default: true },
        products: { type: [SelectedProductSchema], default: [] }, // max 500 (input.js)
        selectionVersion: { type: Number, default: 0 },
        reservationMinutes: { type: Number, default: 15, min: 10, max: 120 },
        maxActiveHolds: { type: Number, default: 200, min: 10, max: 5000 },
        readLimitPerMinute: { type: Number, default: 6000, min: 60, max: 100000 },
        writeLimitPerMinute: { type: Number, default: 600, min: 10, max: 10000 },
        commissionPercent: { type: Number, default: 0, min: 0, max: 100 },
        maxUnsettledAmount: { type: Number, default: 2000, min: 0, max: 1000000 }, // 0 = no limit
        orderNumberPrefix: { type: String, required: true, unique: true }, // /^[A-Z]{2,4}-$/, never "FM-"
        createdBy: { type: ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

export default mongoose.models.Storefront || mongoose.model("Storefront", StorefrontSchema);
