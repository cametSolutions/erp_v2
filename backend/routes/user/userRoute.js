// routes/user/userRoute.js
import express from "express";
import { createStaffUser, listStaffUsers,
  getStaffUserById,
  updateStaffUser,
  deleteStaffUser, } from "../../controllers/userController.js";
import { protect } from "../../middleware/authMiddleware.js";
import { requireAdmin } from "../../middleware/adminMiddleware.js";
import { requireCompanyAccess } from "../../middleware/companyAccessMiddleware.js";
import {
  allocateStaffCompany,
  getVanAllocation,
  listStaffCompanies,
  removeVanAllocation,
  revokeStaffCompany,
  setVanAllocation,
} from "../../controllers/userCompanyConfigController.js";

const router = express.Router();


router.post("/staff", protect, requireAdmin, createStaffUser);
router.get("/staff", protect, requireAdmin, listStaffUsers);         // list
router.get("/staff/:id", protect, requireAdmin, getStaffUserById);   // get one
router.put("/staff/:id", protect, requireAdmin, updateStaffUser);    // update
router.delete("/staff/:id", protect, requireAdmin, deleteStaffUser); // delete
router.get("/staff/:id/companies", protect, requireAdmin, listStaffCompanies);
router.post("/staff/:id/companies", protect, requireAdmin, allocateStaffCompany);
router.delete("/staff/:id/companies/:companyId", protect, requireAdmin, revokeStaffCompany);
router.get("/staff/:id/companies/:cmp_id/van", protect, requireAdmin, requireCompanyAccess, getVanAllocation);
router.put("/staff/:id/companies/:cmp_id/van", protect, requireAdmin, requireCompanyAccess, setVanAllocation);
router.delete("/staff/:id/companies/:cmp_id/van", protect, requireAdmin, requireCompanyAccess, removeVanAllocation);
router.get("/me/companies/:cmp_id/van", protect, requireCompanyAccess, getVanAllocation);
router.put("/me/companies/:cmp_id/van", protect, requireCompanyAccess, setVanAllocation);
router.delete("/me/companies/:cmp_id/van", protect, requireCompanyAccess, removeVanAllocation);
export default router;

