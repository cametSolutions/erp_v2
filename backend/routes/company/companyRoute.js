// routes/company/companyRoute.js
import express from "express";

import { protect } from "../../middleware/authMiddleware.js";
import { requireAdmin } from "../../middleware/adminMiddleware.js";
import { registerCompany,getCompanies,updateCompany,deleteCompany,getCompanyById } from "../../controllers/companyController.js";

const router = express.Router();

router.post("/register", protect, requireAdmin, registerCompany);
router.get("/", protect, getCompanies);          // list
router.put("/:id", protect, requireAdmin, updateCompany);      // edit
router.delete("/:id", protect, requireAdmin, deleteCompany);   // delete
router.get("/:id", protect, getCompanyById);
export default router;
