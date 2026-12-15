import mongoose from "mongoose";

const { ObjectId } = mongoose.Schema.Types;

const StorefrontSettlementSchema = new mongoose.Schema(
    {
        storefront: { type: ObjectId, ref: "Storefront", required: true, index: true },
        status: { type: String, enum: ["pending", "complete"], default: "pending" },
        reference: { type: String, required: true, trim: true, maxlength: 100 },
        settledAt: { type: Date, required: true },
        note: { type: String, default: "", maxlength: 500 },
        orders: { type: [{ type: ObjectId, ref: "Order" }], default: [] },
        orderCount: { type: Number, default: 0 },
        amount: { type: Number, default: 0 },
        createdBy: { type: ObjectId, ref: "User", default: null },
    },
    { timestamps: true }
);

export default mongoose.models.StorefrontSettlement ||
    mongoose.model("StorefrontSettlement", StorefrontSettlementSchema);
