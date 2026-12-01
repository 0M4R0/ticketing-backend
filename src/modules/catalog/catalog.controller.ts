import type { Request, Response } from "express";
import { UnauthorizedError } from "../../utils/errors";
import type { ListEventsFilters } from "./catalog.schema";
import {
  bulkCreateSeats,
  createEvent,
  createEventType,
  createPlace,
  createTicketType,
  deleteEventType,
  getAvailableSeatMap,
  getPublicEventType,
  getPublishedEvent,
  listEventTypes,
  listPublishedEvents,
  publishEvent,
  updateEvent,
  updateEventType,
} from "./catalog.services";

function authenticatedUser(req: Request) {
  if (!req.user) {
    throw new UnauthorizedError("Authentication is required");
  }
  return req.user;
}

export function listEventTypesController(_req: Request, res: Response): void {
  res.json({ eventTypes: listEventTypes() });
}

export function getEventTypeController(req: Request, res: Response): void {
  res.json({ eventType: getPublicEventType(req.params.id as string) });
}

export function createEventTypeController(req: Request, res: Response): void {
  res.status(201).json({ eventType: createEventType(req.body) });
}

export function updateEventTypeController(req: Request, res: Response): void {
  res.json({ eventType: updateEventType(req.params.id as string, req.body) });
}

export function deleteEventTypeController(req: Request, res: Response): void {
  deleteEventType(req.params.id as string);
  res.status(204).end();
}

export function createPlaceController(req: Request, res: Response): void {
  res.status(201).json({ place: createPlace(req.body) });
}

export function bulkCreateSeatsController(req: Request, res: Response): void {
  const { placeId } = req.params as { placeId: string };
  const { seats } = req.body as {
    seats: Array<{ section: string; row: string; seatNumber: string }>;
  };
  res.status(201).json({ seats: bulkCreateSeats(placeId, seats) });
}

export function createEventController(req: Request, res: Response): void {
  const user = authenticatedUser(req);
  res.status(201).json({ event: createEvent(user.id, req.body) });
}

export function updateEventController(req: Request, res: Response): void {
  const user = authenticatedUser(req);
  res.json({
    event: updateEvent(req.params.id as string, user.id, user.role, req.body),
  });
}

export function publishEventController(req: Request, res: Response): void {
  const user = authenticatedUser(req);
  res.json({
    event: publishEvent(req.params.id as string, user.id, user.role),
  });
}

export function listPublishedEventsController(
  req: Request,
  res: Response,
): void {
  res.json(listPublishedEvents(req.query as unknown as ListEventsFilters));
}

export function getPublishedEventController(req: Request, res: Response): void {
  res.json(getPublishedEvent(req.params.id as string));
}

export function createTicketTypeController(req: Request, res: Response): void {
  const user = authenticatedUser(req);
  const { eventId } = req.params as { eventId: string };
  res
    .status(201)
    .json({
      ticketType: createTicketType(eventId, user.id, user.role, req.body),
    });
}

export function getAvailableSeatMapController(
  req: Request,
  res: Response,
): void {
  res.json(
    getAvailableSeatMap(
      req.params.id as string,
      (req.query as { ticketTypeId: string }).ticketTypeId,
    ),
  );
}
