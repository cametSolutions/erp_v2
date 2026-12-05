import express from "express";

import { listPriceLevels } from "../../controllers/priceLevelController.js";
import { protect } from "../../middleware/authMiddleware.js";
import { requireCompanyAccess } from "../../middleware/companyAccessMiddleware.js";

const router = express.Router();

router.get("/", protect, requireCompanyAccess, listPriceLevels);

export default router;
