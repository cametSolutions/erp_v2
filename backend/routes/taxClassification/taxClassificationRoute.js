import express from "express";

import {
  createTaxClassification,
  deleteTaxClassification,
  getTaxClassificationById,
  listTaxClassifications,
  updateTaxClassification,
} from "../../controllers/taxClassificationController.js";
import { protect } from "../../middleware/authMiddleware.js";
import { requireCompanyAccess } from "../../middleware/companyAccessMiddleware.js";

const router = express.Router();

// Validate client company IDs before removing them; controllers use the authorized scope.
const discardClientOwnership = (req, res, next) => {
  if (req.body && typeof req.body === "object") {
    delete req.body.cmp_id;
    delete req.body.cmpId;
    delete req.body.Primary_user_id;
  }
  next();
};

router.get("/", protect, requireCompanyAccess, discardClientOwnership, listTaxClassifications);
router.get("/:id", protect, requireCompanyAccess, discardClientOwnership, getTaxClassificationById);
router.post("/", protect, requireCompanyAccess, discardClientOwnership, createTaxClassification);
router.put("/:id", protect, requireCompanyAccess, discardClientOwnership, updateTaxClassification);
router.delete("/:id", protect, requireCompanyAccess, discardClientOwnership, deleteTaxClassification);

export default router;
