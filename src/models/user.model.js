import { model, Schema } from "mongoose";
import { generateCustomerId } from "../utils/idGenerator.utils.js";

const userSchema = new Schema(
  {
    customerId: {
      type: String,
      trim: true,
    },
    email: {
      type: String,
      default: null,
      // unique: true,
      // index: true,
      //require: true,
    },
    pin: {
      type: String,
      select: false,
    },
    phone: {
      type: String,
      default: null,
      // unique: true,
      // index: true,
      //require: true,
    },
    name: {
      type: String,
      // required: [true, "Name is required"],
      trim: true,
      minlength: [3, "Name must be at least 3 characters"],
      maxlength: [50, "Name cannot exceed 50 characters"],
      validate: {
        validator: function (value) {
          return /^[a-zA-Z\s]+$/.test(value);
        },
        message: "Name can only contain letters and spaces",
      },
    },
    broker: {
      type: String,
      enum: ["Motilal Oswal", "Upstox", "AliceBlue"],
      //require: true,
    },
    traderType: {
      type: String,
      enum: [
        "Day Trader",
        "Momentum Trader",
        "Option Trader",
        "Swing Trader",
        "Trend Trader",
        "Buy Hold Trader",
      ],
      default: "Day Trader",
    },
    source: {
      type: String,
      enum: ["Facebook", "Instagram", "YouTube", "Direct"],
      default: "Direct",
    },
    role: {
      type: String,
      enum: ["user", "executive_admin", "admin"],
      default: "user",
    },
    verified_email: {
      type: Boolean,
      default: false,
    },
    verified_phone: {
      type: Boolean,
      default: false,
    },
    isActive: {
      type: Boolean,
      default: false,
    },
    isBanned: {
      type: Boolean,
      default: false,
      index: true,
    },
    banReason: String,
    bannedAt: Date,
    accountStatus: {
      type: String,
      enum: ["Active", "OnHold", "Closed"],
      default: "Active",
    },
  },
  { timestamps: true }
);

userSchema.index(
  { email: 1 },
  {
    unique: true,
    partialFilterExpression: {
      verified_email: true,
      email: { $type: "string" },
    },
  }
);

userSchema.index(
  { phone: 1 },
  {
    unique: true,
    partialFilterExpression: { phone: { $type: "string" } },
  }
);

userSchema.index(
  { customerId: 1 },
  {
    unique: true,
    partialFilterExpression: { customerId: { $type: "string" } },
  }
);

userSchema.pre("save", function () {
  if (this.isNew && !this.customerId) {
    this.customerId = generateCustomerId();
  }
});

export const User = model("User", userSchema);
