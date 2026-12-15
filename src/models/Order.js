import mongoose from "mongoose";
import { ORDER_STATUSES } from "@/lib/store/orderStatus";

const { ObjectId } = mongoose.Schema.Types;

// Snapshot of a cart line at checkout; later product edits don't change it.
const OrderItemSchema = new mongoose.Schema(
    {
        product: { type: ObjectId, ref: "Product", required: true },
        variantId: { type: ObjectId, required: true },
        name: { type: String, default: "" },
        slug: { type: String, default: "" },
        image: { type: String, default: "" },
        sku: { type: String, default: "" },
        size: { type: String, default: "" },
        color: { type: String, default: "" },
        unitPrice: { type: Number, required: true, min: 0 },
        qty: { type: Number, required: true, min: 1 },
        backorderedQty: { type: Number, default: 0, min: 0 },
    },
    { _id: false }
);

const AddressSchema = new mongoose.Schema(
    {
        fullAddress: { type: String, default: "" },
        houseNo: { type: String, default: "" },
        street: { type: String, default: "" },
        city: { type: String, default: "" },
        state: { type: String, default: "" },
        zip: { type: String, default: "" },
        country: { type: String, default: "US" },
    },
    { _id: false }
);

const PickupSchema = new mongoose.Schema(
    {
        state: { type: String, default: "" },
        city: { type: String, default: "" },
    },
    { _id: false }
);

const HistorySchema = new mongoose.Schema(
    {
        status: { type: String, enum: ORDER_STATUSES, required: true },
        at: { type: Date, default: Date.now },
        by: { type: ObjectId, ref: "User", default: null },
        note: { type: String, default: "" },
    },
    { _id: false }
);

const OrderSchema = new mongoose.Schema(
    {
        number: { type: String, required: true, unique: true },
        user: {
            type: ObjectId,
            ref: "User",
            default: null,
            required: function () {
                return this.source !== "storefront";
            },
        },
        // "storefront" orders are paid on xFlag and pushed here; they have no FlagMag user.
        source: { type: String, enum: ["flagmag", "storefront"], default: "flagmag" },
        storefront: { type: ObjectId, ref: "Storefront", default: null },
        storefrontCustomer: {
            id: { type: String, default: "" },
            email: { type: String, default: "" },
            name: { type: String, default: "" },
        },
        idempotencyKey: { type: String, default: undefined },
        externalPayment: {
            provider: { type: String, default: "" },
            paypalOrderId: { type: String, default: "" },
            captureId: { type: String, default: "" },
            currency: { type: String, default: "" },
            captureStatus: { type: String, default: "" },
            payerEmail: { type: String, default: "" },
            capturedAmount: { type: Number, default: 0 },
            capturedAt: { type: Date, default: null },
        },
        reservation: {
            expiresAt: { type: Date, default: null },
            stockHeld: { type: Boolean, default: false },
            // True only after holdStock has taken every line; a hold cut short by an error stays false.
            holdComplete: { type: Boolean, default: false },
            holdLeaseUntil: { type: Date, default: null },
            heldQty: { type: [Number], default: [] },
            returnPending: { type: Boolean, default: false },
            releasedAt: { type: Date, default: null },
            releaseReason: { type: String, default: "" },
        },
        settlement: {
            status: { type: String, enum: ["none", "unsettled", "settled", "void"], default: "none" },
            amountOwed: { type: Number, default: 0 },
            commissionPercent: { type: Number, default: 0 },
            batch: { type: ObjectId, ref: "StorefrontSettlement", default: null },
            reference: { type: String, default: "" },
            settledAt: { type: Date, default: null },
        },
        contact: {
            name: { type: String, default: "" },
            phone: { type: String, default: "" },
            email: { type: String, default: "" },
        },
        items: { type: [OrderItemSchema], default: [] },
        fulfillment: {
            type: { type: String, enum: ["ship", "pickup"], required: true },
            methodId: { type: String, default: "" },
            methodName: { type: String, default: "" },
            price: { type: Number, default: 0 },
            address: { type: AddressSchema, default: null },
            pickup: { type: PickupSchema, default: null },
            tracking: {
                carrier: { type: String, default: "" },
                number: { type: String, default: "" },
                url: { type: String, default: "" },
            },
        },
        giftWrap: {
            selected: { type: Boolean, default: false },
            price: { type: Number, default: 0 },
        },
        coupon: {
            type: new mongoose.Schema(
                {
                    code: { type: String, default: "" },
                    type: { type: String, enum: ["percent", "fixed"] },
                    value: { type: Number, default: 0 },
                    discount: { type: Number, default: 0 },
                },
                { _id: false }
            ),
            default: null,
        },
        totals: {
            subtotal: { type: Number, default: 0 },
            discount: { type: Number, default: 0 },
            giftWrap: { type: Number, default: 0 },
            shipping: { type: Number, default: 0 },
            taxRate: { type: Number, default: 0 },
            tax: { type: Number, default: 0 },
            total: { type: Number, default: 0 },
        },
        cartHash: { type: String, default: "" },
        paypal: {
            orderId: { type: String, default: "" },
            captureId: { type: String, default: "" },
        },
        status: { type: String, enum: ORDER_STATUSES, default: "pending_payment" },
        needsReview: {
            flag: { type: Boolean, default: false },
            reasons: {
                type: [{
                    type: String,
                    enum: ["oversold", "amount_mismatch", "payment_pending", "fulfilment_error", "payment_unconfirmed", "storefront_credit_limit", "stock_return_failed"],
                }],
                default: [],
            },
        },
        history: { type: [HistorySchema], default: [] },
        paidAt: { type: Date, default: null },
        // Set when PayPal declined the payment; such an order is never reused for a retry.
        paymentFailedAt: { type: Date, default: null },
    },
    { timestamps: true }
);

OrderSchema.index({ user: 1, createdAt: -1 });
OrderSchema.index({ status: 1, createdAt: -1 });
OrderSchema.index({ "paypal.orderId": 1 });
OrderSchema.index({ "items.product": 1, user: 1, status: 1 });
OrderSchema.index({ storefront: 1, "storefrontCustomer.id": 1, createdAt: -1 });
OrderSchema.index({ storefront: 1, "settlement.status": 1, paidAt: -1 });
OrderSchema.index({ source: 1, status: 1, "reservation.stockHeld": 1, "reservation.expiresAt": 1 });
OrderSchema.index(
    { storefront: 1, idempotencyKey: 1 },
    { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }
);

export default mongoose.models.Order || mongoose.model("Order", OrderSchema);
