import mongoose from "mongoose";
import Company from "../Model/CompanySchema.js";
import UserCompanyConfig from "../Model/UserCompanyConfig.js";
import {
  isStaffUser,
  resolveAdminOwnerId,
  resolveCurrentUserId,
} from "./companyScope.js";

export function applyTransactionCreatorScope(req, filter = {}) {
  if (isStaffUser(req)) {
    const currentUserId = resolveCurrentUserId(req);
    if (!currentUserId) {
      return { ...filter, created_by: null };
    }

    const normalizedCreatedBy = mongoose.Types.ObjectId.isValid(currentUserId)
      ? new mongoose.Types.ObjectId(currentUserId)
      : currentUserId;

    return {
      ...filter,
      created_by: normalizedCreatedBy,
    };
  }

  return filter;
}

export async function getAccessibleCompanyIds(req) {
  const adminOwnerId = resolveAdminOwnerId(req);
  if (!adminOwnerId) return [];

  const filter = { owner: adminOwnerId };
  if (isStaffUser(req)) {
    if (!resolveCurrentUserId(req) || !req.user.owner) return [];
    const assignedIds = await UserCompanyConfig.find({ userId: req.user.id })
      .distinct("companyId");
    filter._id = { $in: assignedIds };
  }

  return Company.find(filter).distinct("_id");
}

export { isStaffUser, resolveAdminOwnerId, resolveCurrentUserId };
