import mongoose from "mongoose";

import Company from "../Model/CompanySchema.js";
import { Godown } from "../Model/ProductSubDetails.js";
import User from "../Model/UserSchema.js";
import UserCompanyConfig from "../Model/UserCompanyConfig.js";

async function findOwnedStaff(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    res.status(400).json({ message: "Invalid staff id" });
    return null;
  }

  const staff = await User.findOne({
    _id: req.params.id,
    role: "staff",
    owner: req.user.id,
  }).select("_id");

  if (!staff) res.status(404).json({ message: "Staff user not found" });
  return staff;
}

async function findOwnedCompany(req, res, companyId) {
  if (!mongoose.isValidObjectId(companyId)) {
    res.status(400).json({ message: "Invalid company id" });
    return null;
  }

  const company = await Company.findOne({
    _id: companyId,
    owner: req.user.id,
  }).select("_id");

  if (!company) res.status(404).json({ message: "Company not found" });
  return company;
}

export async function listStaffCompanies(req, res) {
  try {
    const staff = await findOwnedStaff(req, res);
    if (!staff) return;

    const ownedCompanyIds = await Company.find({ owner: req.user.id }).distinct("_id");
    const configurations = await UserCompanyConfig.find({
      userId: staff._id,
      companyId: { $in: ownedCompanyIds },
    }).sort({ createdAt: 1 });

    return res.json(configurations);
  } catch (error) {
    console.error("listStaffCompanies error:", error);
    return res.status(500).json({ message: "Failed to fetch staff companies" });
  }
}

export async function allocateStaffCompany(req, res) {
  try {
    const staff = await findOwnedStaff(req, res);
    if (!staff) return;

    const company = await findOwnedCompany(req, res, req.body?.companyId);
    if (!company) return;

    const existing = await UserCompanyConfig.findOne({
      userId: staff._id,
      companyId: company._id,
    });
    if (existing) return res.json(existing);

    const configuration = await UserCompanyConfig.create({
      userId: staff._id,
      companyId: company._id,
    });

    return res.status(201).json(configuration);
  } catch (error) {
    // Concurrent allocations can race on the unique index; return the winner.
    if (error.code === 11000) {
      const configuration = await UserCompanyConfig.findOne({
        userId: req.params.id,
        companyId: req.body?.companyId,
      });
      if (configuration) return res.json(configuration);
    }
    console.error("allocateStaffCompany error:", error);
    return res.status(500).json({ message: "Failed to allocate company" });
  }
}

export async function revokeStaffCompany(req, res) {
  try {
    const staff = await findOwnedStaff(req, res);
    if (!staff) return;

    const company = await findOwnedCompany(req, res, req.params.companyId);
    if (!company) return;

    const result = await UserCompanyConfig.deleteOne({
      userId: staff._id,
      companyId: company._id,
    });

    if (!result.deletedCount) {
      return res.status(404).json({ message: "Company allocation not found" });
    }

    return res.json({ message: "Company access revoked" });
  } catch (error) {
    console.error("revokeStaffCompany error:", error);
    return res.status(500).json({ message: "Failed to revoke company access" });
  }
}

function vanResponse(userId, companyId, configuration) {
  return {
    userId: String(userId),
    companyId: String(companyId),
    vanGodownId: configuration?.vanGodownId ? String(configuration.vanGodownId) : null,
  };
}

async function findVanTarget(req, res) {
  if (!req.params.id) {
    return {
      userId: req.user.id,
      isSelf: true,
      isAdminSelf: req.user.role === "admin",
    };
  }
  const staff = await findOwnedStaff(req, res);
  return staff ? { userId: staff._id, isSelf: false, isAdminSelf: false } : null;
}

async function findVanConfiguration(req, res, target) {
  const configuration = await UserCompanyConfig.findOne({
    userId: target.userId,
    companyId: req.companyId,
  });
  if (!configuration && !target.isAdminSelf) {
    res.status(404).json({ message: "Company allocation not found" });
  }
  return configuration;
}

function sendVanError(res, error) {
  console.error("Van allocation error:", error);
  return res.status(500).json({ message: "Failed to manage Van allocation" });
}

export async function getVanAllocation(req, res) {
  try {
    const target = await findVanTarget(req, res);
    if (!target) return;
    const configuration = await findVanConfiguration(req, res, target);
    if (!configuration && !target.isAdminSelf) return;
    return res.json(vanResponse(target.userId, req.companyId, configuration));
  } catch (error) {
    return sendVanError(res, error);
  }
}

export async function setVanAllocation(req, res) {
  try {
    const target = await findVanTarget(req, res);
    if (!target) return;
    // Staff self-service is their existing company/Van Sale permission. The
    // company-access middleware and this configuration lookup both enforce it.
    if (!target.isAdminSelf && !await findVanConfiguration(req, res, target)) return;
    const vanGodownId = req.body?.vanGodownId;
    if (!mongoose.isValidObjectId(vanGodownId)) {
      return res.status(400).json({ message: "Invalid vanGodownId" });
    }

    const godown = await Godown.findOne({
      _id: vanGodownId,
      cmp_id: req.companyId,
      // Staff use Godowns owned by their admin, not Godowns in another owner's
      // company. Admins own their own Godowns.
      Primary_user_id: req.user.owner || req.user.id,
    }).select("_id");
    if (!godown) return res.status(404).json({ message: "Godown not found" });

    // Only admin self-allocation may create a configuration document.
    const configuration = await UserCompanyConfig.findOneAndUpdate(
      { userId: target.userId, companyId: req.companyId },
      {
        $set: { vanGodownId: godown._id },
        ...(target.isAdminSelf
          ? { $setOnInsert: { userId: target.userId, companyId: req.companyId } }
          : {}),
      },
      { returnDocument: "after", upsert: target.isAdminSelf, runValidators: true },
    );
    if (!configuration) return res.status(404).json({ message: "Company allocation not found" });
    return res.json(vanResponse(target.userId, req.companyId, configuration));
  } catch (error) {
    return sendVanError(res, error);
  }
}

export async function removeVanAllocation(req, res) {
  try {
    const target = await findVanTarget(req, res);
    if (!target) return;
    // A staff member may only remove their own Van on a company already
    // allocated to them. Admin routes retain allocation control for staff.
    if (!target.isAdminSelf && !await findVanConfiguration(req, res, target)) return;

    const configuration = await UserCompanyConfig.findOneAndUpdate(
      { userId: target.userId, companyId: req.companyId },
      { $set: { vanGodownId: null } },
      { returnDocument: "after" },
    );
    if (!configuration && !target.isAdminSelf) {
      return res.status(404).json({ message: "Company allocation not found" });
    }
    return res.json(vanResponse(target.userId, req.companyId, configuration));
  } catch (error) {
    return sendVanError(res, error);
  }
}
