import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import type { Request } from "express";

const minute = 60 * 1000;

export const healthCheckLimiter = rateLimit({
  windowMs: minute,
  limit: 60,
  keyGenerator: (req: Request) => ipKeyGenerator(req.ip ?? "unknown"),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many health checks. Please try again later." },
});
