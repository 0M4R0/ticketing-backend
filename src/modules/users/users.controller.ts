import type { Request, Response } from "express";
import { UnauthorizedError } from "../../utils/errors";
import {
  getProfile,
  listUsers,
  updateProfile,
  banUser,
  unbanUser,
} from "./users.services";
import type { ListUsersFilters } from "./users.schema";

function authenticatedUserId(req: Request): string {
  if (!req.user) throw new UnauthorizedError("Authentication is required");
  return req.user.id;
}

export function listUsersController(req: Request, res: Response): void {
  res.json(listUsers(req.query as unknown as ListUsersFilters));
}

export function getCurrentUserController(req: Request, res: Response): void {
  res.json({ user: getProfile(authenticatedUserId(req)) });
}

export function updateCurrentUserController(req: Request, res: Response): void {
  res.json({ user: updateProfile(authenticatedUserId(req), req.body) });
}

export function banUserController(req: Request, res: Response): void {
  res.json({ user: banUser(req.params.userId as string, req.body?.reason) });
}

export function unbanUserController(req: Request, res: Response): void {
  res.json({ user: unbanUser(req.params.userId as string) });
}
