import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const testDirectory = mkdtempSync(path.join(os.tmpdir(), "ticketing-catalog-"));

let db: typeof import("../src/config/database").db;
let closeDatabase: typeof import("../src/config/database").closeDatabase;
let createApp: typeof import("../src/app").createApp;
let createAccessToken: typeof import("../src/modules/auth/auth.services").createAccessToken;
let server: import("node:http").Server;
let baseUrl: string;

function createAuthenticatedSession(
  email: string,
  role: "user" | "admin" | "organizador",
) {
  const userId = randomUUID();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, role, status)
     VALUES (?, ?, ?, ?, ?, 'active')`,
  ).run(userId, "Catalog Test", email, "test-password-hash", role);
  const sessionId = randomUUID();
  db.prepare(
    `INSERT INTO user_sessions (id, user_id, refresh_token_hash, expires_at)
     VALUES (?, ?, ?, ?)`,
  ).run(sessionId, userId, `refresh-${email}`, new Date(Date.now() + 60 * 60_000).toISOString());
  const token = createAccessToken({ id: userId, role }, sessionId);
  return { userId, headers: { authorization: `Bearer ${token}` } };
}

async function request(
  route: string,
  options: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: options.method ?? "GET",
    headers: {
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  return response;
}

before(async () => {
  process.env.NODE_ENV = "test";
  process.env.PORT = "10000";
  process.env.CLIENT_URL = "http://localhost:3000";
  process.env.DB_PATH = path.join(testDirectory, "catalog.test.db");
  process.env.JWT_ACCESS_SECRET = "catalog-module-test-secret-at-least-32-chars";
  process.env.ACCESS_TOKEN_TTL = "15m";
  process.env.REFRESH_TOKEN_TTL_DAYS = "30";
  process.env.ORDER_TTL_MINUTES = "15";

  ({ db, closeDatabase } = await import("../src/config/database"));
  ({ createApp } = await import("../src/app"));
  ({ createAccessToken } = await import("../src/modules/auth/auth.services"));
  db.exec(readFileSync(path.join(process.cwd(), "migrations", "001_init.sql"), "utf8"));
  await new Promise<void>((resolve) => {
    server = createApp().listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  closeDatabase();
  rmSync(testDirectory, { recursive: true, force: true });
});

test("event type writes require admin and the public list returns created types", async () => {
  const admin = createAuthenticatedSession("catalog-admin@example.com", "admin");
  const organizer = createAuthenticatedSession("catalog-organizer@example.com", "organizador");
  const name = `Concert ${randomUUID()}`;

  const forbidden = await request("/event-types", {
    method: "POST",
    headers: organizer.headers,
    body: { name },
  });
  assert.equal(forbidden.status, 403);

  const created = await request("/event-types", {
    method: "POST",
    headers: admin.headers,
    body: { name, description: "Live music" },
  });
  assert.equal(created.status, 201);
  const { eventType } = (await created.json()) as { eventType: { id: string; name: string } };
  assert.equal(eventType.name, name);

  const listed = await request("/event-types");
  assert.equal(listed.status, 200);
  const payload = (await listed.json()) as { eventTypes: Array<{ id: string }> };
  assert.ok(payload.eventTypes.some((item) => item.id === eventType.id));

  const detail = await request(`/event-types/${eventType.id}`);
  assert.equal(detail.status, 200);
  const updated = await request(`/event-types/${eventType.id}`, {
    method: "PATCH",
    headers: admin.headers,
    body: { description: "Updated description" },
  });
  assert.equal(updated.status, 200);
  assert.equal(((await updated.json()) as { eventType: { description: string } }).eventType.description, "Updated description");

  const deleted = await request(`/event-types/${eventType.id}`, {
    method: "DELETE",
    headers: admin.headers,
  });
  assert.equal(deleted.status, 204);
  assert.equal((await request(`/event-types/${eventType.id}`)).status, 404);
});

test("draft events stay private and organizers cannot edit another organizer's event", async () => {
  const admin = createAuthenticatedSession("catalog-admin-2@example.com", "admin");
  const organizerA = createAuthenticatedSession("catalog-owner-a@example.com", "organizador");
  const organizerB = createAuthenticatedSession("catalog-owner-b@example.com", "organizador");
  const eventTypeId = randomUUID();
  db.prepare("INSERT INTO event_type (id, name) VALUES (?, ?)").run(eventTypeId, "Concert");
  const placeAResponse = await request("/places", {
    method: "POST",
    headers: organizerA.headers,
    body: { name: "Venue A", city: "Santo Domingo", capacity: 50 },
  });
  const placeBResponse = await request("/places", {
    method: "POST",
    headers: organizerB.headers,
    body: { name: "Venue B", city: "Santiago", capacity: 50 },
  });
  assert.equal(placeAResponse.status, 201);
  assert.equal(placeBResponse.status, 201);
  const placeA = ((await placeAResponse.json()) as { place: { id: string } }).place.id;
  const placeB = ((await placeBResponse.json()) as { place: { id: string } }).place.id;
  const seatsAResponse = await request(`/places/${placeA}/seats`, {
    method: "POST",
    headers: organizerA.headers,
    body: { seats: [{ section: "Floor", row: "A", seatNumber: "1" }] },
  });
  const seatsBResponse = await request(`/places/${placeB}/seats`, {
    method: "POST",
    headers: organizerB.headers,
    body: {
      seats: [
        { section: "Floor", row: "A", seatNumber: "1" },
        { section: "Floor", row: "A", seatNumber: "2" },
      ],
    },
  });
  assert.equal(seatsAResponse.status, 201);
  assert.equal(seatsBResponse.status, 201);
  const otherPlaceSeat = ((await seatsAResponse.json()) as { seats: Array<{ id: string }> }).seats[0].id;
  const venueSeats = ((await seatsBResponse.json()) as { seats: Array<{ id: string }> }).seats;
  const [venueSeatOne, venueSeatTwo] = venueSeats.map((seat) => seat.id);
  const duplicateSeatBatch = await request(`/places/${placeB}/seats`, {
    method: "POST",
    headers: organizerB.headers,
    body: {
      seats: [
        { section: "Balcony", row: "B", seatNumber: "1" },
        { section: "Floor", row: "A", seatNumber: "1" },
      ],
    },
  });
  assert.equal(duplicateSeatBatch.status, 409);
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS count FROM seats WHERE place_id = ?").get(placeB) as { count: number }).count,
    2,
  );

  const eventResponse = await request("/events", {
    method: "POST",
    headers: organizerB.headers,
    body: {
      title: "Private draft",
      placeId: placeB,
      eventTypeId,
      startDate: "2027-02-10T20:00:00.000Z",
      finishDate: "2027-02-10T23:00:00.000Z",
    },
  });
  assert.equal(eventResponse.status, 201);
  const { event } = (await eventResponse.json()) as { event: { id: string; status: string } };
  assert.equal(event.status, "draft");

  const draftList = await request("/events");
  const draftListPayload = (await draftList.json()) as { events: Array<{ id: string }> };
  assert.equal(draftListPayload.events.some((item) => item.id === event.id), false);
  assert.equal((await request(`/events/${event.id}`)).status, 404);

  const deniedEdit = await request(`/events/${event.id}`, {
    method: "PATCH",
    headers: organizerA.headers,
    body: { title: "Hijacked title" },
  });
  assert.equal(deniedEdit.status, 403);
  const deniedPublish = await request(`/events/${event.id}/publish`, {
    method: "POST",
    headers: organizerA.headers,
  });
  assert.equal(deniedPublish.status, 403);

  const wrongVenue = await request(`/events/${event.id}/ticket-types`, {
    method: "POST",
    headers: organizerB.headers,
    body: {
      name: "Wrong venue seats",
      admissionType: "numbered seat",
      priceCents: 2500,
      seatIds: [otherPlaceSeat],
    },
  });
  assert.equal(wrongVenue.status, 400);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM ticket_type WHERE event_id = ?").get(event.id)?.count, 0);

  const tierResponse = await request(`/events/${event.id}/ticket-types`, {
    method: "POST",
    headers: organizerB.headers,
    body: {
      name: "Floor",
      admissionType: "numbered seat",
      priceCents: 2500,
      seatIds: [venueSeatOne, venueSeatTwo],
    },
  });
  assert.equal(tierResponse.status, 201);
  const { ticketType } = (await tierResponse.json()) as {
    ticketType: { id: string; totalQuantity: number; availableQuantity: number };
  };
  assert.equal(ticketType.totalQuantity, 2);
  assert.equal(ticketType.availableQuantity, 2);

  const published = await request(`/events/${event.id}/publish`, {
    method: "POST",
    headers: organizerB.headers,
  });
  assert.equal(published.status, 200);
  const publicEventResponse = await request(`/events/${event.id}`);
  assert.equal(publicEventResponse.status, 200);
  const publicEventPayload = (await publicEventResponse.json()) as {
    ticketTypes: Array<{ id: string; availableQuantity: number }>;
  };
  assert.equal(publicEventPayload.ticketTypes[0].availableQuantity, 2);

  const eventDate = "2027-02-10T20:00:00.000Z";
  const orderId = randomUUID();
  const orderItemId = randomUUID();
  const liveTicketId = randomUUID();
  const cancelledTicketId = randomUUID();
  db.prepare("INSERT INTO orders (id, user_id, event_id, total_cents, status) VALUES (?, ?, ?, ?, ?)").run(
    orderId,
    organizerB.userId,
    event.id,
    5000,
    "confirmed",
  );
  db.prepare(
    `INSERT INTO order_items (id, order_id, ticket_type_id, quantity, unit_price_cents, subtotal_cents)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(orderItemId, orderId, ticketType.id, 2, 2500, 5000);
  const insertTicket = db.prepare(
    "INSERT INTO tickets (id, order_item_id, event_id, seat_id, unique_code, status) VALUES (?, ?, ?, ?, ?, ?)",
  );
  insertTicket.run(liveTicketId, orderItemId, event.id, venueSeatOne, randomUUID(), "active");
  insertTicket.run(cancelledTicketId, orderItemId, event.id, venueSeatTwo, randomUUID(), "active");

  const allOccupied = await request(`/events/${event.id}/seat-map?ticketTypeId=${ticketType.id}`);
  assert.equal(allOccupied.status, 200);
  assert.equal(((await allOccupied.json()) as { availableQuantity: number }).availableQuantity, 0);

  db.prepare("UPDATE tickets SET status = 'cancelled', cancelled_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    cancelledTicketId,
  );
  const mapResponse = await request(`/events/${event.id}/seat-map?ticketTypeId=${ticketType.id}`);
  assert.equal(mapResponse.status, 200);
  const map = (await mapResponse.json()) as {
    seats: Array<{ id: string }>;
    availableQuantity: number;
  };
  assert.equal(map.availableQuantity, 1);
  assert.deepEqual(map.seats.map((seat) => seat.id), [venueSeatTwo]);

  const filteredList = await request("/events?type=concert&city=Santiago&date=2027-02-10&page=1&pageSize=5");
  assert.equal(filteredList.status, 200);
  const filtered = (await filteredList.json()) as {
    events: Array<{ id: string }>;
    pagination: { page: number; pageSize: number; total: number };
  };
  assert.deepEqual(filtered.events.map((item) => item.id), [event.id]);
  assert.deepEqual(filtered.pagination, { page: 1, pageSize: 5, total: 1, totalPages: 1 });

  const adminEdit = await request(`/events/${event.id}`, {
    method: "PATCH",
    headers: admin.headers,
    body: { title: "Admin updated title" },
  });
  assert.equal(adminEdit.status, 200);
});
