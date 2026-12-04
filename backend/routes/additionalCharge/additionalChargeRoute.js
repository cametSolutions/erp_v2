import express from "express";

import { listAdditionalCharges } from "../../controllers/additionalChargeController.js";
import { protect } from "../../middleware/authMiddleware.js";
import { requireCompanyAccess } from "../../middleware/companyAccessMiddleware.js";

const router = express.Router();

router.get("/", protect, requireCompanyAccess, listAdditionalCharges);

export default router;
