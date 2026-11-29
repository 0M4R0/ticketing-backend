import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import { requireRole } from "../../middleware/require-role.middleware";
import { validate } from "../../middleware/validate.middleware";
import {
  bulkCreateSeatsController,
  createEventController,
  createEventTypeController,
  createPlaceController,
  createTicketTypeController,
  deleteEventTypeController,
  getEventTypeController,
  getAvailableSeatMapController,
  getPublishedEventController,
  listEventTypesController,
  listPublishedEventsController,
  publishEventController,
  updateEventController,
  updateEventTypeController,
} from "./catalog.controller";
import {
  bulkCreateSeatsSchema,
  createEventSchema,
  createEventTypeSchema,
  createPlaceSchema,
  createTicketTypeSchema,
  eventIdParamsSchema,
  eventTypeParamsSchema,
  listEventsSchema,
  ticketSeatMapSchema,
  updateEventSchema,
  updateEventTypeSchema,
} from "./catalog.schema";
import {
  bulkSeatsLimit,
  catalogIpLimit,
  eventTypeWriteLimit,
  eventWriteLimit,
  getEventLimit,
  listEventTypesLimit,
  listEventsLimit,
  placeCreateLimit,
  seatMapLimit,
  ticketTypeCreateLimit,
} from "./catalog.rate-limit";

const router = Router();

// Protect catalog endpoints before auth without consuming a quota for other API routes.
router.use(["/event-types", "/places", "/events"], catalogIpLimit);

// Event types are publicly readable; writes use the shared admin role guard.
router.get("/event-types", listEventTypesLimit, listEventTypesController);
router.get(
  "/event-types/:id",
  listEventTypesLimit,
  validate(eventTypeParamsSchema),
  getEventTypeController,
);
router.post(
  "/event-types",
  requireAuth,
  requireRole("admin"),
  eventTypeWriteLimit,
  validate(createEventTypeSchema),
  createEventTypeController,
);
router.patch(
  "/event-types/:id",
  requireAuth,
  requireRole("admin"),
  eventTypeWriteLimit,
  validate(updateEventTypeSchema),
  updateEventTypeController,
);
router.delete(
  "/event-types/:id",
  requireAuth,
  requireRole("admin"),
  eventTypeWriteLimit,
  validate(eventTypeParamsSchema),
  deleteEventTypeController,
);

router.post(
  "/places",
  requireAuth,
  requireRole("admin", "organizador"),
  placeCreateLimit,
  validate(createPlaceSchema),
  createPlaceController,
);
router.post(
  "/places/:placeId/seats",
  requireAuth,
  requireRole("admin", "organizador"),
  bulkSeatsLimit,
  validate(bulkCreateSeatsSchema),
  bulkCreateSeatsController,
);

router.get(
  "/events",
  listEventsLimit,
  validate(listEventsSchema),
  listPublishedEventsController,
);
router.post(
  "/events",
  requireAuth,
  requireRole("admin", "organizador"),
  eventWriteLimit,
  validate(createEventSchema),
  createEventController,
);
router.get(
  "/events/:id/seat-map",
  seatMapLimit,
  validate(ticketSeatMapSchema),
  getAvailableSeatMapController,
);
router.post(
  "/events/:eventId/ticket-types",
  requireAuth,
  requireRole("admin", "organizador"),
  ticketTypeCreateLimit,
  validate(createTicketTypeSchema),
  createTicketTypeController,
);
router.patch(
  "/events/:id",
  requireAuth,
  requireRole("admin", "organizador"),
  eventWriteLimit,
  validate(updateEventSchema),
  updateEventController,
);
router.post(
  "/events/:id/publish",
  requireAuth,
  requireRole("admin", "organizador"),
  eventWriteLimit,
  validate(eventIdParamsSchema),
  publishEventController,
);
router.get(
  "/events/:id",
  getEventLimit,
  validate(eventIdParamsSchema),
  getPublishedEventController,
);

export default router;
