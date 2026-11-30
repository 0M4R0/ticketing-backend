import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { validate } from "../../middleware/validate.middleware";
import {
  createOrderController,
  getOrderController,
  listOrdersController,
} from "./orders.controller";
import { createOrderSchema, orderIdParamsSchema } from "./orders.schema";

const router = Router();

router.use(requireAuth);
router.post("/", validate(createOrderSchema), createOrderController);
router.get("/", listOrdersController);
router.get("/:id", validate(orderIdParamsSchema), getOrderController);

export default router;
