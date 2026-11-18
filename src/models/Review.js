import mongoose from "mongoose";
import { REVIEW_TOPICS } from "@/lib/store/reviewInput.js";

const { ObjectId } = mongoose.Schema.Types;

const ReviewSchema = new mongoose.Schema(
    {
        product: { type: ObjectId, ref: "Product", required: true },
        user: { type: ObjectId, ref: "User", default: null },
        source: { type: String, enum: ["buyer", "admin"], default: "buyer" },
        authorName: { type: String, required: true, trim: true, maxlength: 80 },
        rating: { type: Number, required: true, min: 1, max: 5 },
        recommend: { type: Boolean, required: true },
        comfort: { type: Number, enum: [1, 2, 3], default: null },
        fit: { type: String, enum: ["small", "true", "large", null], default: null },
        topics: { type: [{ type: String, enum: REVIEW_TOPICS }], default: [] },
        title: { type: String, default: "", trim: true, maxlength: 120 },
        body: { type: String, required: true, trim: true, maxlength: 2000 },
        status: { type: String, enum: ["pending", "approved", "hidden"], default: "pending" },
        verified: { type: Boolean, default: false },
        reviewedAt: { type: Date, default: Date.now },
    },
    { timestamps: true }
);

ReviewSchema.index({ product: 1, user: 1 }, { unique: true, partialFilterExpression: { user: { $type: "objectId" } } });
ReviewSchema.index({ product: 1, status: 1, reviewedAt: -1 });

export default mongoose.models.Review || mongoose.model("Review", ReviewSchema);
