import { Router } from "express";
import * as contactController from "../controllers/contact.controller";
import { asyncHandler } from "../middlewares/asyncHandler";

const router = Router();

router.get("/", asyncHandler(contactController.list));

export default router;
