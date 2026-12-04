import express from "express";

import {
  getTallyIntegrationInfo,
  sendTallyIntegrationKeyEmail,
} from "../../controllers/integrationController.js";
import { protect } from "../../middleware/authMiddleware.js";
import { requireAdmin } from "../../middleware/adminMiddleware.js";
import { requireCompanyAccess } from "../../middleware/companyAccessMiddleware.js";

const router = express.Router();

router.get("/tally", protect, requireAdmin, requireCompanyAccess, getTallyIntegrationInfo);
router.post(
  "/tally/send-key",
  protect,
  requireAdmin,
  requireCompanyAccess,
  sendTallyIntegrationKeyEmail,
);

export default router;
