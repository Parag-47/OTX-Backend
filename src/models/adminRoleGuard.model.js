import { model, Schema } from "mongoose";

const adminRoleGuardSchema = new Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 },
  updatedAt: { type: Date, default: Date.now },
});

export const AdminRoleGuard = model("AdminRoleGuard", adminRoleGuardSchema);
