import mongoose from "mongoose";

const CouponSchema = new mongoose.Schema(
    {
        code: { type: String, required: [true, "Coupon code is required"], trim: true, uppercase: true, unique: true },
        type: { type: String, enum: ["percent", "fixed"], required: true },
        value: { type: Number, required: true, min: 0 },
        minSubtotal: { type: Number, default: 0, min: 0 },
        startsAt: { type: Date, default: null },
        endsAt: { type: Date, default: null },
        maxUses: { type: Number, default: null },
        usedCount: { type: Number, default: 0, min: 0 },
        active: { type: Boolean, default: true },
    },
    { timestamps: true }
);

export default mongoose.models.Coupon || mongoose.model("Coupon", CouponSchema);
