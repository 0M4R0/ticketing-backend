import { randomUUID } from "node:crypto";
import { db } from "../../config/database";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "../../utils/errors";
import type {
  CreateEventInput,
  CreateEventTypeInput,
  CreatePlaceInput,
  CreateTicketTypeInput,
  UpdateEventInput,
  UpdateEventTypeInput,
} from "./catalog.schema";

type Role = "user" | "admin" | "organizador";

type EventRow = {
  id: string;
  organizer_id: string;
  place_id: string;
  event_type_id: string;
  title: string;
  description: string | null;
  image_url: string | null;
  capacity: number | null;
  start_date: string;
  finish_date: string;
  status: string;
  created_at: string;
  updated_at: string;
  place_name: string;
  place_address: string | null;
  place_city: string | null;
  event_type_name: string;
  event_type_description: string | null;
};

function sqliteCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error))
    return undefined;
  return String((error as { code: unknown }).code);
}

function throwCatalogConstraint(error: unknown, context: string): never {
  const code = sqliteCode(error);
  if (
    code === "SQLITE_CONSTRAINT_UNIQUE" ||
    code === "SQLITE_CONSTRAINT_PRIMARYKEY"
  ) {
    throw new ConflictError(context);
  }
  if (code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
    throw new BadRequestError("A referenced catalog record does not exist");
  }
  if (code === "SQLITE_CONSTRAINT_TRIGGER") {
    throw new BadRequestError(
      "One or more seats do not belong to the event place",
    );
  }
  throw error;
}

type EventTypeRow = {
  id: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
};

function serializeEventType(row: EventTypeRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const eventTypeFields = `id, name, description, created_at, updated_at`;

export function listEventTypes() {
  const rows = db
    .prepare(
      `SELECT ${eventTypeFields} FROM event_type ORDER BY name COLLATE NOCASE`,
    )
    .all() as EventTypeRow[];

  return rows.map(serializeEventType);
}

export function getPublicEventType(id: string) {
  const row = db
    .prepare(`SELECT ${eventTypeFields} FROM event_type WHERE id = ?`)
    .get(id) as EventTypeRow | undefined;

  if (!row) {
    throw new NotFoundError("Event type not found");
  }

  return serializeEventType(row);
}

export function createEventType(input: CreateEventTypeInput) {
  const id = randomUUID();
  try {
    db.prepare(
      "INSERT INTO event_type (id, name, description) VALUES (?, ?, ?)",
    ).run(id, input.name, input.description ?? null);
  } catch (error) {
    throwCatalogConstraint(
      error,
      "An event type with this name already exists",
    );
  }
  return getPublicEventType(id);
}

export function updateEventType(id: string, input: UpdateEventTypeInput) {
  const assignments: string[] = [];
  const values: (string | null)[] = [];

  if (input.name !== undefined) {
    assignments.push("name = ?");
    values.push(input.name);
  }

  if (input.description !== undefined) {
    assignments.push("description = ?");
    values.push(input.description);
  }

  assignments.push("updated_at = ?");
  values.push(new Date().toISOString(), id);

  try {
    const result = db
      .prepare(`UPDATE event_type SET ${assignments.join(", ")} WHERE id = ?`)
      .run(...values);

    if (!result.changes) {
      throw new NotFoundError("Event type not found");
    }
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw error;
    }
    throwCatalogConstraint(
      error,
      "An event type with this name already exists",
    );
  }
  return getPublicEventType(id);
}

export function deleteEventType(id: string): void {
  try {
    const result = db.prepare("DELETE FROM event_type WHERE id = ?").run(id);
    if (!result.changes) {
      throw new NotFoundError("Event type not found");
    }
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw error;
    }
    if (sqliteCode(error) === "SQLITE_CONSTRAINT_FOREIGNKEY") {
      throw new ConflictError("Event type is used by one or more events");
    }
    throw error;
  }
}

export function createPlace(input: CreatePlaceInput) {
  const id = randomUUID();
  db.prepare(
    "INSERT INTO places (id, name, address, city, capacity) VALUES (?, ?, ?, ?, ?)",
  ).run(
    id,
    input.name,
    input.address ?? null,
    input.city ?? null,
    input.capacity ?? null,
  );
  const row = db
    .prepare(
      "SELECT id, name, address, city, capacity, created_at, updated_at FROM places WHERE id = ?",
    )
    .get(id) as {
    id: string;
    name: string;
    address: string | null;
    city: string | null;
    capacity: number | null;
    created_at: string;
    updated_at: string;
  };
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    city: row.city,
    capacity: row.capacity,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function bulkCreateSeats(
  placeId: string,
  seats: Array<{ section: string; row: string; seatNumber: string }>,
) {
  const place = db
    .prepare("SELECT capacity FROM places WHERE id = ?")
    .get(placeId) as { capacity: number | null } | undefined;
  if (!place) throw new NotFoundError("Place not found");

  const insert = db.prepare(
    "INSERT INTO seats (id, place_id, section, row, seat_number) VALUES (?, ?, ?, ?, ?)",
  );
  const createSeat = (seat: (typeof seats)[number]) => {
    const id = randomUUID();
    insert.run(id, placeId, seat.section, seat.row, seat.seatNumber);
    return { id, placeId, ...seat };
  };

  const create = db.transaction(() => {
    if (place.capacity === null) {
      return seats.map(createSeat);
    }

    const count = db
      .prepare("SELECT COUNT(*) AS count FROM seats WHERE place_id = ?")
      .get(placeId) as { count: number };
    if (count.count + seats.length > place.capacity) {
      throw new BadRequestError("The place capacity would be exceeded");
    }

    return seats.map(createSeat);
  });

  try {
    return create.immediate();
  } catch (error) {
    if (error instanceof BadRequestError) throw error;
    throwCatalogConstraint(
      error,
      "A seat with the same section, row, and number already exists",
    );
  }
}

function findEventRow(id: string, publishedOnly = false): EventRow | undefined {
  return db
    .prepare(
      `SELECT
         e.id, e.organizer_id, e.place_id, e.event_type_id, e.title, e.description,
         e.image_url, e.capacity, e.start_date, e.finish_date, e.status,
         e.created_at, e.updated_at,
         p.name AS place_name, p.address AS place_address, p.city AS place_city,
         et.name AS event_type_name, et.description AS event_type_description
       FROM events e
       INNER JOIN places p ON p.id = e.place_id
       INNER JOIN event_type et ON et.id = e.event_type_id
       WHERE e.id = ? ${publishedOnly ? "AND e.status = 'published'" : ""}`,
    )
    .get(id) as EventRow | undefined;
}

function serializeEvent(row: EventRow) {
  return {
    id: row.id,
    organizerId: row.organizer_id,
    title: row.title,
    description: row.description,
    imageUrl: row.image_url,
    capacity: row.capacity,
    startDate: row.start_date,
    finishDate: row.finish_date,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    place: {
      id: row.place_id,
      name: row.place_name,
      address: row.place_address,
      city: row.place_city,
    },
    eventType: {
      id: row.event_type_id,
      name: row.event_type_name,
      description: row.event_type_description,
    },
  };
}

function assertEditor(eventId: string, userId: string, role: Role): EventRow {
  const event = findEventRow(eventId);
  if (!event) throw new NotFoundError("Event not found");
  if (role !== "admin" && event.organizer_id !== userId) {
    throw new ForbiddenError("You can only manage your own events");
  }
  return event;
}

function normalizeDate(value: string): string {
  return new Date(value).toISOString();
}

function validateEventReferences(placeId: string, eventTypeId: string): void {
  if (!db.prepare("SELECT 1 FROM places WHERE id = ?").get(placeId)) {
    throw new NotFoundError("Place not found");
  }
  if (!db.prepare("SELECT 1 FROM event_type WHERE id = ?").get(eventTypeId)) {
    throw new NotFoundError("Event type not found");
  }
}

export function createEvent(userId: string, input: CreateEventInput) {
  validateEventReferences(input.placeId, input.eventTypeId);
  const id = randomUUID();
  db.prepare(
    `INSERT INTO events (
       id, organizer_id, place_id, event_type_id, title, description, image_url,
       capacity, start_date, finish_date, status
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
  ).run(
    id,
    userId,
    input.placeId,
    input.eventTypeId,
    input.title,
    input.description ?? null,
    input.imageUrl ?? null,
    input.capacity ?? null,
    normalizeDate(input.startDate),
    normalizeDate(input.finishDate),
  );
  const row = findEventRow(id);
  if (!row) {
      throw new NotFoundError("Event not found");
    }
  return serializeEvent(row);
}

export function updateEvent(
  eventId: string,
  userId: string,
  role: Role,
  input: UpdateEventInput,
) {
  const update = db.transaction(() => {
    const current = assertEditor(eventId, userId, role);
    const placeId = input.placeId ?? current.place_id;
    const eventTypeId = input.eventTypeId ?? current.event_type_id;
    const startDate = input.startDate ?? current.start_date;
    const finishDate = input.finishDate ?? current.finish_date;
    if (Date.parse(finishDate) < Date.parse(startDate)) {
      throw new BadRequestError("finishDate must be after startDate");
    }
    validateEventReferences(placeId, eventTypeId);

    if (
      input.placeId &&
      input.placeId !== current.place_id &&
      db
        .prepare("SELECT 1 FROM ticket_type_seats WHERE event_id = ? LIMIT 1")
        .get(eventId)
    ) {
      throw new BadRequestError(
        "The event place cannot change after seats are assigned to ticket types",
      );
    }

    const assignments: string[] = [];
    const values: Array<string | number | null> = [];
    const add = (
      column: string,
      value: string | number | null | undefined,
      date = false,
    ) => {
      if (value === undefined) return;
      assignments.push(`${column} = ?`);
      let normalizedValue = value;
      if (date && typeof value === "string") {
        normalizedValue = normalizeDate(value);
      }
      values.push(normalizedValue);
    };
    add("title", input.title);
    add("description", input.description);
    add("image_url", input.imageUrl);
    add("capacity", input.capacity);
    add("place_id", input.placeId);
    add("event_type_id", input.eventTypeId);
    add("start_date", input.startDate, true);
    add("finish_date", input.finishDate, true);
    assignments.push("updated_at = ?");
    values.push(new Date().toISOString(), eventId);

    try {
      db.prepare(
        `UPDATE events SET ${assignments.join(", ")} WHERE id = ?`,
      ).run(...values);
    } catch (error) {
      throwCatalogConstraint(error, "The event could not be updated");
    }
  });
  update.immediate();

  const row = findEventRow(eventId);
  if (!row) {
    throw new NotFoundError("Event not found");
  }
  return serializeEvent(row);
}

export function publishEvent(eventId: string, userId: string, role: Role) {
  assertEditor(eventId, userId, role);
  db.prepare(
    "UPDATE events SET status = 'published', updated_at = ? WHERE id = ?",
  ).run(new Date().toISOString(), eventId);
  const row = findEventRow(eventId);
  
  if (!row) {
    throw new NotFoundError("Event not found");
  }
  return serializeEvent(row);
}

export function listPublishedEvents(filters: {
  type?: string;
  city?: string;
  date?: string;
  page: number;
  pageSize: number;
}) {
  const conditions = ["e.status = 'published'"];
  const values: string[] = [];
  if (filters.type) {
    conditions.push("(et.id = ? OR et.name = ? COLLATE NOCASE)");
    values.push(filters.type, filters.type);
  }
  if (filters.city) {
    conditions.push("p.city = ? COLLATE NOCASE");
    values.push(filters.city);
  }
  if (filters.date) {
    conditions.push("date(e.start_date) = date(?)");
    values.push(filters.date);
  }
  const where = conditions.join(" AND ");
  const totalRow = db
    .prepare(
      `SELECT COUNT(*) AS total FROM events e
       INNER JOIN places p ON p.id = e.place_id
       INNER JOIN event_type et ON et.id = e.event_type_id
       WHERE ${where}`,
    )
    .get(...values) as { total: number };
  const rows = db
    .prepare(
      `SELECT
         e.id, e.organizer_id, e.place_id, e.event_type_id, e.title, e.description,
         e.image_url, e.capacity, e.start_date, e.finish_date, e.status,
         e.created_at, e.updated_at,
         p.name AS place_name, p.address AS place_address, p.city AS place_city,
         et.name AS event_type_name, et.description AS event_type_description
       FROM events e
       INNER JOIN places p ON p.id = e.place_id
       INNER JOIN event_type et ON et.id = e.event_type_id
       WHERE ${where}
       ORDER BY e.start_date ASC, e.id ASC
       LIMIT ? OFFSET ?`,
    )
    .all(
      ...values,
      filters.pageSize,
      (filters.page - 1) * filters.pageSize,
    ) as EventRow[];
  return {
    events: rows.map(serializeEvent),
    pagination: {
      page: filters.page,
      pageSize: filters.pageSize,
      total: totalRow.total,
      totalPages: Math.ceil(totalRow.total / filters.pageSize),
    },
  };
}

function getTicketTypesForEvent(eventId: string) {
  return db
    .prepare(
      `SELECT
         tt.id, tt.name, tt.description, tt.admission_type, tt.price_cents,
         tt.total_quantity, tt.available_quantity, tt.start_of_sale, tt.end_of_sale,
         tt.created_at, tt.updated_at,
         CASE WHEN tt.admission_type = 'numbered seat' THEN (
           SELECT COUNT(*)
           FROM ticket_type_seats tts
           LEFT JOIN tickets t
             ON t.event_id = tts.event_id AND t.seat_id = tts.seat_id AND t.status != 'cancelled'
           WHERE tts.ticket_type_id = tt.id AND tts.event_id = tt.event_id AND t.id IS NULL
         ) ELSE tt.available_quantity END AS remaining_quantity
       FROM ticket_type tt
       WHERE tt.event_id = ?
       ORDER BY tt.created_at, tt.id`,
    )
    .all(eventId) as Array<{
    id: string;
    name: string;
    description: string | null;
    admission_type: string;
    price_cents: number;
    total_quantity: number;
    available_quantity: number;
    start_of_sale: string | null;
    end_of_sale: string | null;
    created_at: string;
    updated_at: string;
    remaining_quantity: number;
  }>;
}

function serializeTicketType(
  row: ReturnType<typeof getTicketTypesForEvent>[number],
) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    admissionType: row.admission_type,
    priceCents: row.price_cents,
    totalQuantity: row.total_quantity,
    availableQuantity: row.remaining_quantity,
    startOfSale: row.start_of_sale,
    endOfSale: row.end_of_sale,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getPublishedEvent(eventId: string) {
  const row = findEventRow(eventId, true);
  if (!row) throw new NotFoundError("Event not found");
  return {
    event: serializeEvent(row),
    ticketTypes: getTicketTypesForEvent(eventId).map(serializeTicketType),
  };
}

export function createTicketType(
  eventId: string,
  userId: string,
  role: Role,
  input: CreateTicketTypeInput,
) {
  assertEditor(eventId, userId, role);
  const id = randomUUID();
  const numbered = input.admissionType === "numbered seat";
  const totalQuantity = numbered ? input.seatIds.length : input.totalQuantity;
  const insert = db.transaction(() => {
    db.prepare(
      `INSERT INTO ticket_type (
         id, event_id, name, description, admission_type, price_cents,
         total_quantity, available_quantity, start_of_sale, end_of_sale
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      eventId,
      input.name,
      input.description ?? null,
      input.admissionType,
      input.priceCents,
      totalQuantity,
      totalQuantity,
      input.startOfSale ? normalizeDate(input.startOfSale) : null,
      input.endOfSale ? normalizeDate(input.endOfSale) : null,
    );
    if (!numbered) return;

    const insertSeat = db.prepare(
      "INSERT INTO ticket_type_seats (id, ticket_type_id, event_id, seat_id) VALUES (?, ?, ?, ?)",
    );
    for (const seatId of input.seatIds) {
      insertSeat.run(randomUUID(), id, eventId, seatId);
    }
  });
  try {
    insert.immediate();
  } catch (error) {
    throwCatalogConstraint(
      error,
      "A seat is already assigned or does not belong to the event place",
    );
  }
  const result = getTicketTypesForEvent(eventId).find(
    (ticketType) => ticketType.id === id,
  );
  if (!result) throw new NotFoundError("Ticket type not found");
  return serializeTicketType(result);
}

export function getAvailableSeatMap(eventId: string, ticketTypeId: string) {
  const event = findEventRow(eventId, true);
  if (!event) throw new NotFoundError("Event not found");
  const ticketType = db
    .prepare(
      "SELECT id, admission_type FROM ticket_type WHERE id = ? AND event_id = ?",
    )
    .get(ticketTypeId, eventId) as
    { id: string; admission_type: string } | undefined;
  if (!ticketType) throw new NotFoundError("Ticket type not found");
  if (ticketType.admission_type !== "numbered seat") {
    throw new BadRequestError("This ticket type does not have assigned seats");
  }
  const rows = db
    .prepare(
      `SELECT s.id, s.section, s.row, s.seat_number
       FROM ticket_type_seats tts
       INNER JOIN seats s ON s.id = tts.seat_id
       LEFT JOIN tickets t
         ON t.event_id = tts.event_id AND t.seat_id = tts.seat_id AND t.status != 'cancelled'
       WHERE tts.event_id = ? AND tts.ticket_type_id = ? AND t.id IS NULL
       ORDER BY s.section COLLATE NOCASE, s.row COLLATE NOCASE, s.seat_number COLLATE NOCASE, s.id`,
    )
    .all(eventId, ticketTypeId) as Array<{
    id: string;
    section: string;
    row: string;
    seat_number: string;
  }>;
  return {
    eventId,
    ticketTypeId,
    availableQuantity: rows.length,
    seats: rows.map((seat) => ({
      id: seat.id,
      section: seat.section,
      row: seat.row,
      seatNumber: seat.seat_number,
    })),
  };
}
