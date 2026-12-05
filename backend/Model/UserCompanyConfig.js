import mongoose from "mongoose";

const userCompanyConfigSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true },
    vanGodownId: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  { timestamps: true },
);

// One allocation per staff and company also makes repeated allocation safe.
userCompanyConfigSchema.index({ userId: 1, companyId: 1 }, { unique: true });

export default mongoose.model("UserCompanyConfig", userCompanyConfigSchema);
