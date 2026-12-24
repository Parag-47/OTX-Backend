import { model, Schema } from "mongoose";
import { getFeePercentage, calculateOrderPricing } from "../utils/investment.utils.js";
const orderSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    stockId: {
      type: Schema.Types.ObjectId,
      ref: "Stock",
      required: true,
    },
    quantity: {
      type: Number,
      required: true,
      min: [1, "Quantity must be at least 1"],
    },
    pricePerShare: {
      type: Number,
      required: true, // in Paise
    },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    orderId: {
      type: String,
      unique: true,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// 1. baseAmount (in Paise)
orderSchema.virtual("baseAmount").get(function () {
  return this.quantity * this.pricePerShare;
});

// 2. feePercentage (%)
orderSchema.virtual("feePercentage").get(function () {
  return getFeePercentage(this.quantity * this.pricePerShare);
});

// 3. transactionFee (in Paise)
orderSchema.virtual("transactionFee").get(function () {
  return calculateOrderPricing(this.quantity, this.pricePerShare).transactionFee;
});

// 4. gst (in Paise, 18% of transactionFee)
orderSchema.virtual("gst").get(function () {
  return calculateOrderPricing(this.quantity, this.pricePerShare).gst;
});

// 5. totalPayable (in Paise)
orderSchema.virtual("totalPayable").get(function () {
  return calculateOrderPricing(this.quantity, this.pricePerShare).totalPayable;
});

// 6. refundAmount (in Paise)
orderSchema.virtual("refundAmount").get(function () {
  return this.status === "rejected" ? this.totalPayable : 0;
});


export const Order = model("Order", orderSchema);
