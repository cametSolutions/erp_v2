import express from "express";

import {
  getProductById,
  createManualProduct,
  updateManualProduct,
  deleteManualProduct,
  listBrands,
  listCategories,
  listGodowns,
  downloadProductMaster,
  listProducts,
  listSubcategories,
} from "../../controllers/productController.js";
import { protect } from "../../middleware/authMiddleware.js";
import { requireCompanyAccess } from "../../middleware/companyAccessMiddleware.js";

const router = express.Router();

const discardClientOwnership = (req, res, next) => {
  if (req.body && typeof req.body === "object") {
    delete req.body.cmp_id;
    delete req.body.cmpId;
    delete req.body.Primary_user_id;
    delete req.body.product_master_id;
  }
  next();
};

router.get("/brands", protect, requireCompanyAccess, listBrands);
router.get("/categories", protect, requireCompanyAccess, listCategories);
router.get("/subcategories", protect, requireCompanyAccess, listSubcategories);
router.get("/godowns", protect, requireCompanyAccess, listGodowns);
// Keep this above /:id so "offline-master" is not treated as a Product id.
router.get("/offline-master", protect, requireCompanyAccess, downloadProductMaster);
router.post("/", protect, requireCompanyAccess, discardClientOwnership, createManualProduct);
router.get("/", protect, requireCompanyAccess, listProducts);
router.put("/:id", protect, requireCompanyAccess, discardClientOwnership, updateManualProduct);
router.delete("/:id", protect, requireCompanyAccess, deleteManualProduct);
router.get("/:id", protect, requireCompanyAccess, getProductById);

export default router;
