import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const testDirectory = mkdtempSync(path.join(os.tmpdir(), "ticketing-orders-"));

let db: typeof import("../src/config/database").db;
let closeDatabase: typeof import("../src/config/database").closeDatabase;
let createApp: typeof import("../src/app").createApp;
let createAccessToken: typeof import("../src/modules/auth/auth.services").createAccessToken;
let server: import("node:http").Server;
let baseUrl: string;

function createAuthenticatedSession(email: string) {
  const userId = randomUUID();
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, role, status)
     VALUES (?, ?, ?, ?, 'user', 'active')`,
  ).run(userId, "Order Test", email, "test-password-hash");
  const sessionId = randomUUID();
  db.prepare(
    `INSERT INTO user_sessions (id, user_id, refresh_token_hash, expires_at)
     VALUES (?, ?, ?, ?)`,
  ).run(
    sessionId,
    userId,
    `refresh-${email}`,
    new Date(Date.now() + 60 * 60_000).toISOString(),
  );
  const token = createAccessToken({ id: userId, role: "user" }, sessionId);
  return { userId, headers: { authorization: `Bearer ${token}` } };
}

async function request(
  route: string,
  options: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
) {
  return fetch(`${baseUrl}${route}`, {
    method: options.method ?? "GET",
    headers: {
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

function createEventAndTicketType(options: {
  admissionType?: "no assigned seat" | "numbered seat";
  quantity: number;
  priceCents?: number;
}) {
  const placeId = randomUUID();
  db.prepare("INSERT INTO places (id, name) VALUES (?, ?)").run(
    placeId,
    `Venue ${placeId}`,
  );
  const eventTypeId = randomUUID();
  db.prepare("INSERT INTO event_type (id, name) VALUES (?, ?)").run(
    eventTypeId,
    `Type ${eventTypeId}`,
  );
  const organizer = createAuthenticatedSession(`organizer-${randomUUID()}@example.com`);
  const eventId = randomUUID();
  const eventStart = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
  const eventFinish = new Date(Date.now() + 48 * 60 * 60_000).toISOString();
  db.prepare(
    `INSERT INTO events (
       id, organizer_id, place_id, event_type_id, title, start_date, finish_date, status
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'published')`,
  ).run(
    eventId,
    organizer.userId,
    placeId,
    eventTypeId,
    `Event ${eventId}`,
    eventStart,
    eventFinish,
  );

  const admissionType = options.admissionType ?? "no assigned seat";
  const ticketTypeId = randomUUID();
  const saleStart = new Date(Date.now() - 60_000).toISOString();
  const saleEnd = new Date(Date.now() + 60 * 60_000).toISOString();
  db.prepare(
    `INSERT INTO ticket_type (
       id, event_id, name, admission_type, price_cents, total_quantity,
       available_quantity, start_of_sale, end_of_sale
     ) VALUES (?, ?, 'Standard', ?, ?, ?, ?, ?, ?)`,
  ).run(
    ticketTypeId,
    eventId,
    admissionType,
    options.priceCents ?? 1250,
    options.quantity,
    options.quantity,
    saleStart,
    saleEnd,
  );

  let seatId: string | undefined;
  if (admissionType === "numbered seat") {
    seatId = randomUUID();
    db.prepare(
      "INSERT INTO seats (id, place_id, section, row, seat_number) VALUES (?, ?, 'A', '1', '1')",
    ).run(seatId, placeId);
    db.prepare(
      "INSERT INTO ticket_type_seats (id, ticket_type_id, event_id, seat_id) VALUES (?, ?, ?, ?)",
    ).run(randomUUID(), ticketTypeId, eventId, seatId);
  }

  return { eventId, ticketTypeId, seatId };
}

before(async () => {
  process.env.NODE_ENV = "test";
  process.env.PORT = "10000";
  process.env.CLIENT_URL = "http://localhost:3000";
  process.env.DB_PATH = path.join(testDirectory, "orders.test.db");
  process.env.JWT_ACCESS_SECRET = "orders-module-test-secret-at-least-32-chars";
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

test("only one parallel order can claim the last ticket, and prices come from the server", async () => {
  const event = createEventAndTicketType({ quantity: 1, priceCents: 2345 });
  const firstUser = createAuthenticatedSession(`buyer-${randomUUID()}@example.com`);
  const secondUser = createAuthenticatedSession(`buyer-${randomUUID()}@example.com`);
  const body = {
    eventId: event.eventId,
    items: [{ ticketTypeId: event.ticketTypeId, quantity: 1, priceCents: 1 }],
    totalCents: 1,
  };

  const responses = await Promise.all([
    request("/orders", { method: "POST", headers: firstUser.headers, body }),
    request("/orders", { method: "POST", headers: secondUser.headers, body }),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  assert.equal(
    (db.prepare("SELECT available_quantity FROM ticket_type WHERE id = ?").get(event.ticketTypeId) as { available_quantity: number }).available_quantity,
    0,
  );

  const winnerIndex = responses[0].status === 201 ? 0 : 1;
  const winner = winnerIndex === 0 ? firstUser : secondUser;
  const orderResponse = await responses[winnerIndex].json() as {
    order: {
      id: string;
      totalCents: number;
      items: Array<{ quantity: number; unitPriceCents: number; subtotalCents: number; tickets: Array<{ status: string; seatId: string | null }> }>;
      payment: { amountCents: number; status: string };
    };
  };
  assert.equal(orderResponse.order.totalCents, 2345);
  assert.equal(orderResponse.order.items[0].unitPriceCents, 2345);
  assert.equal(orderResponse.order.items[0].subtotalCents, 2345);
  assert.equal(orderResponse.order.items[0].tickets.length, 1);
  assert.equal(orderResponse.order.items[0].tickets[0].status, "reserved");
  assert.equal(orderResponse.order.items[0].tickets[0].seatId, null);
  assert.equal(orderResponse.order.payment.amountCents, 2345);
  assert.equal(orderResponse.order.payment.status, "pending");

  const mine = await request("/orders", { headers: winner.headers });
  assert.equal(mine.status, 200);
  assert.equal(((await mine.json()) as { orders: unknown[] }).orders.length, 1);
  const other = winnerIndex === 0 ? secondUser : firstUser;
  const idorAttempt = await request(`/orders/${orderResponse.order.id}`, { headers: other.headers });
  assert.equal(idorAttempt.status, 404);
});

test("confirming a mock payment confirms the order and activates its tickets", async () => {
  const event = createEventAndTicketType({ quantity: 2 });
  const buyer = createAuthenticatedSession(`payment-buyer-${randomUUID()}@example.com`);
  const createResponse = await request("/orders", {
    method: "POST",
    headers: buyer.headers,
    body: {
      eventId: event.eventId,
      items: [{ ticketTypeId: event.ticketTypeId, quantity: 1 }],
    },
  });
  assert.equal(createResponse.status, 201);
  const created = await createResponse.json() as { order: { id: string } };

  const confirmResponse = await request(
    `/orders/${created.order.id}/payments/confirm`,
    { method: "POST", headers: buyer.headers },
  );
  assert.equal(confirmResponse.status, 200);
  const confirmed = await confirmResponse.json() as {
    order: {
      status: string;
      expiresAt: string | null;
      payment: { status: string };
      items: Array<{ tickets: Array<{ status: string }> }>;
    };
  };
  assert.equal(confirmed.order.status, "confirmed");
  assert.equal(confirmed.order.expiresAt, null);
  assert.equal(confirmed.order.payment.status, "completed");
  assert.equal(confirmed.order.items[0].tickets[0].status, "active");
  assert.equal(
    (db.prepare("SELECT available_quantity FROM ticket_type WHERE id = ?").get(event.ticketTypeId) as { available_quantity: number }).available_quantity,
    1,
  );
  assert.equal(
    (db.prepare("SELECT provider FROM payments WHERE order_id = ?").get(created.order.id) as { provider: string }).provider,
    "mock",
  );
});

test("failing a mock payment cancels tickets, restores stock, and cannot restore twice", async () => {
  const event = createEventAndTicketType({
    admissionType: "numbered seat",
    quantity: 1,
  });
  const buyer = createAuthenticatedSession(`payment-buyer-${randomUUID()}@example.com`);
  const createResponse = await request("/orders", {
    method: "POST",
    headers: buyer.headers,
    body: {
      eventId: event.eventId,
      items: [{
        ticketTypeId: event.ticketTypeId,
        quantity: 1,
        seatIds: [event.seatId],
      }],
    },
  });
  assert.equal(createResponse.status, 201);
  const created = await createResponse.json() as { order: { id: string } };
  assert.equal(
    (db.prepare("SELECT available_quantity FROM ticket_type WHERE id = ?").get(event.ticketTypeId) as { available_quantity: number }).available_quantity,
    0,
  );

  const failResponse = await request(
    `/orders/${created.order.id}/payments/fail`,
    { method: "POST", headers: buyer.headers },
  );
  assert.equal(failResponse.status, 200);
  const failed = await failResponse.json() as {
    order: {
      status: string;
      payment: { status: string };
      items: Array<{ tickets: Array<{ status: string }> }>;
    };
  };
  assert.equal(failed.order.status, "cancelled");
  assert.equal(failed.order.payment.status, "failed");
  assert.equal(failed.order.items[0].tickets[0].status, "cancelled");
  assert.equal(
    (db.prepare("SELECT available_quantity FROM ticket_type WHERE id = ?").get(event.ticketTypeId) as { available_quantity: number }).available_quantity,
    1,
  );

  const retryResponse = await request(
    `/orders/${created.order.id}/payments/fail`,
    { method: "POST", headers: buyer.headers },
  );
  assert.equal(retryResponse.status, 409);
  assert.equal(
    (db.prepare("SELECT available_quantity FROM ticket_type WHERE id = ?").get(event.ticketTypeId) as { available_quantity: number }).available_quantity,
    1,
  );

  const newBuyer = createAuthenticatedSession(`seat-retry-${randomUUID()}@example.com`);
  const replacementOrder = await request("/orders", {
    method: "POST",
    headers: newBuyer.headers,
    body: {
      eventId: event.eventId,
      items: [{
        ticketTypeId: event.ticketTypeId,
        quantity: 1,
        seatIds: [event.seatId],
      }],
    },
  });
  assert.equal(replacementOrder.status, 201);
});

test("only one user can reserve a numbered seat and a failed reservation rolls stock back", async () => {
  const event = createEventAndTicketType({
    admissionType: "numbered seat",
    quantity: 2,
  });
  const firstUser = createAuthenticatedSession(`seat-buyer-${randomUUID()}@example.com`);
  const secondUser = createAuthenticatedSession(`seat-buyer-${randomUUID()}@example.com`);
  const body = {
    eventId: event.eventId,
    items: [{ ticketTypeId: event.ticketTypeId, quantity: 1, seatIds: [event.seatId] }],
  };

  const responses = await Promise.all([
    request("/orders", { method: "POST", headers: firstUser.headers, body }),
    request("/orders", { method: "POST", headers: secondUser.headers, body }),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  assert.equal(
    (db.prepare("SELECT available_quantity FROM ticket_type WHERE id = ?").get(event.ticketTypeId) as { available_quantity: number }).available_quantity,
    1,
  );
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS count FROM tickets WHERE event_id = ? AND seat_id = ? AND status = 'reserved'").get(event.eventId, event.seatId) as { count: number }).count,
    1,
  );
});
