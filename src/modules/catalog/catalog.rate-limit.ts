import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import type { Request } from "express";

const minute = 60 * 1000;
const quarterHour = 15 * minute;

const ipKey = (req: Request): string => ipKeyGenerator(req.ip ?? "unknown");
const accountKey = (req: Request): string =>
  req.user?.id
    ? `user:${req.user.id}`
    : `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;

function createLimiter(
  windowMs: number,
  limit: number,
  message: string,
  keyGenerator: (req: Request) => string,
) {
  return rateLimit({
    windowMs,
    limit,
    keyGenerator,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: message },
  });
}

export const catalogIpLimit = createLimiter(
  minute,
  200,
  "Too many catalog requests from this IP.",
  ipKey,
);

// Public reads are limited by IP.
export const listEventTypesLimit = createLimiter(
  minute,
  60,
  "Too many event type requests.",
  ipKey,
);
export const listEventsLimit = createLimiter(
  minute,
  60,
  "Too many event list requests.",
  ipKey,
);
export const getEventLimit = createLimiter(
  minute,
  60,
  "Too many event detail requests.",
  ipKey,
);
export const seatMapLimit = createLimiter(
  minute,
  30,
  "Too many seat map requests.",
  ipKey,
);

// Writes are limited per authenticated account, with an IP fallback.
export const eventTypeWriteLimit = createLimiter(
  quarterHour,
  20,
  "Too many event type changes, please try again later.",
  accountKey,
);
export const placeCreateLimit = createLimiter(
  quarterHour,
  10,
  "Too many place creation attempts, please try again later.",
  accountKey,
);
export const bulkSeatsLimit = createLimiter(
  quarterHour,
  10,
  "Too many bulk seat creation attempts, please try again later.",
  accountKey,
);
export const eventWriteLimit = createLimiter(
  quarterHour,
  20,
  "Too many event changes, please try again later.",
  accountKey,
);
export const ticketTypeCreateLimit = createLimiter(
  quarterHour,
  20,
  "Too many ticket type creation attempts, please try again later.",
  accountKey,
);
