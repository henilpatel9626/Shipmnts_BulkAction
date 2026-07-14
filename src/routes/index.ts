import { Router } from "express";
import bulkActionRoutes from "./bulkAction.routes";
import contactRoutes from "./contact.routes";

const router = Router();

router.get("/health", (_req, res) => res.status(200).json({ success: true, status: "ok" }));
router.use("/bulk-actions", bulkActionRoutes);
router.use("/contacts", contactRoutes);

export default router;
