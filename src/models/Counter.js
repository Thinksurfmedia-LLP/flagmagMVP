import mongoose from "mongoose";

// Named sequences (e.g. "order" for store order numbers), bumped with findOneAndUpdate $inc + upsert.
const CounterSchema = new mongoose.Schema(
    {
        _id: { type: String, required: true },
        seq: { type: Number, default: 0 },
    },
    { versionKey: false }
);

export default mongoose.models.Counter || mongoose.model("Counter", CounterSchema);
