import type { Request, Response } from "express";
import { UnauthorizedError } from "../../utils/errors";
import {
  confirmPayment,
  createOrder,
  failPayment,
  getOrder,
  listOrders,
} from "./orders.services";

function authenticatedUserId(req: Request): string {
  if (!req.user) throw new UnauthorizedError("Authentication is required");
  return req.user.id;
}

export function createOrderController(req: Request, res: Response): void {
  const order = createOrder(authenticatedUserId(req), req.body);
  res.status(201).json({ order });
}

export function listOrdersController(req: Request, res: Response): void {
  res.json({ orders: listOrders(authenticatedUserId(req)) });
}

export function getOrderController(req: Request, res: Response): void {
  const order = getOrder(authenticatedUserId(req), req.params.id as string);
  res.json({ order });
}

export function confirmPaymentController(req: Request, res: Response): void {
  const userId = authenticatedUserId(req);
  const orderId = req.params.id as string;
  confirmPayment(userId, orderId);
  res.json({ order: getOrder(userId, orderId) });
}

export function failPaymentController(req: Request, res: Response): void {
  const userId = authenticatedUserId(req);
  const orderId = req.params.id as string;
  failPayment(userId, orderId);
  res.json({ order: getOrder(userId, orderId) });
}
