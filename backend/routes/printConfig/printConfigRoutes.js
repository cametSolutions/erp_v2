import express from "express";

import {
  getPrintConfiguration,
  updatePrintConfiguration,
} from "../../controllers/printConfigController.js";
import { requireCompanyAccess } from "../../middleware/companyAccessMiddleware.js";

const router = express.Router();

router.get("/:cmp_id/:voucher_type", requireCompanyAccess, getPrintConfiguration);
router.patch("/:cmp_id/:voucher_type", requireCompanyAccess, updatePrintConfiguration);

export default router;
