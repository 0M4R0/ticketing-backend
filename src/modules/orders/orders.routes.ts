import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { validate } from "../../middleware/validate.middleware";
import {
  confirmPaymentController,
  createOrderController,
  failPaymentController,
  getOrderController,
  listOrdersController,
} from "./orders.controller";
import { createOrderSchema, orderIdParamsSchema } from "./orders.schema";

const router = Router();

router.use(requireAuth);
router.post("/", validate(createOrderSchema), createOrderController);
router.get("/", listOrdersController);
router.get("/:id", validate(orderIdParamsSchema), getOrderController);
router.post(
  "/:id/payments/confirm",
  validate(orderIdParamsSchema),
  confirmPaymentController,
);
router.post(
  "/:id/payments/fail",
  validate(orderIdParamsSchema),
  failPaymentController,
);

export default router;
