import { Router } from "express";
import * as bulkActionController from "../controllers/bulkAction.controller";
import { asyncHandler } from "../middlewares/asyncHandler";

const router = Router();

router.post("/", asyncHandler(bulkActionController.create));
router.get("/", asyncHandler(bulkActionController.list));
router.get("/:actionId", asyncHandler(bulkActionController.getById));
router.get("/:actionId/stats", asyncHandler(bulkActionController.getStats));
router.get("/:actionId/logs", asyncHandler(bulkActionController.getLogs));

export default router;
