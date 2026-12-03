import { randomUUID } from "node:crypto";
import { db } from "../../config/database";
import { env } from "../../config/env";
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from "../../utils/errors";
import type { CreateOrderInput } from "./orders.schema";

const MAX_TICKETS_PER_ORDER = 10;

type EventSaleRow = {
  id: string;
  status: string;
};

type TicketTypeRow = {
  id: string;
  event_id: string;
  admission_type: "no assigned seat" | "numbered seat";
  price_cents: number;
};

type PreparedOrderItem = {
  ticketType: TicketTypeRow;
  quantity: number;
  seatIds: string[];
  subtotalCents: number;
};

type SqliteError = Error & { code?: string };

function isLiveSeatUniqueConstraint(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const sqliteError = error as SqliteError;
  return (
    sqliteError.code === "SQLITE_CONSTRAINT_UNIQUE" &&
    (sqliteError.message.includes("tickets.event_id, tickets.seat_id") ||
      sqliteError.message.includes("ux_tickets_live_seat"))
  );
}

const createOrderTransaction = db.transaction(
  (userId: string, input: CreateOrderInput) => {
    const nowDate = new Date();
    const now = nowDate.getTime();
    const nowIso = nowDate.toISOString();

    const event = db
      .prepare("SELECT id, status FROM events WHERE id = ?")
      .get(input.eventId) as EventSaleRow | undefined;
    if (!event) throw new NotFoundError("Event not found");
    if (event.status !== "published") {
      throw new ConflictError("Event is not available for sale");
    }

    const totalQuantity = input.items.reduce(
      (total, item) => total + item.quantity,
      0,
    );
    if (totalQuantity > MAX_TICKETS_PER_ORDER) {
      throw new BadRequestError(
        `An order may contain at most ${MAX_TICKETS_PER_ORDER} tickets`,
      );
    }

    const selectTicketType = db.prepare(
      `SELECT tt.id, tt.event_id, tt.admission_type, tt.price_cents,
              tt.start_of_sale, tt.end_of_sale
         FROM ticket_type tt
        WHERE tt.id = ? AND tt.event_id = ?`,
    );
    const preparedItems: PreparedOrderItem[] = input.items.map((item) => {
      const ticketType = selectTicketType.get(
        item.ticketTypeId,
        input.eventId,
      ) as
        | (TicketTypeRow & {
            start_of_sale: string | null;
            end_of_sale: string | null;
          })
        | undefined;
      if (!ticketType) {
        throw new BadRequestError(
          "A ticket type does not belong to this event",
        );
      }

      if (
        (ticketType.start_of_sale !== null &&
          now < Date.parse(ticketType.start_of_sale)) ||
        (ticketType.end_of_sale !== null &&
          now > Date.parse(ticketType.end_of_sale))
      ) {
        throw new ConflictError("Tickets are not currently on sale");
      }

      const seatIds = item.seatIds ?? [];
      if (ticketType.admission_type === "numbered seat") {
        if (seatIds.length !== item.quantity) {
          throw new BadRequestError(
            "Select exactly one seat for each numbered ticket",
          );
        }
        const placeholders = seatIds.map(() => "?").join(", ");
        const row = db
          .prepare(
            `SELECT COUNT(*) AS count
               FROM ticket_type_seats
              WHERE ticket_type_id = ? AND event_id = ?
                AND seat_id IN (${placeholders})`,
          )
          .get(ticketType.id, input.eventId, ...seatIds) as { count: number };
        if (row.count !== item.quantity) {
          throw new BadRequestError(
            "One or more selected seats do not belong to this ticket type",
          );
        }
      } else if (item.seatIds !== undefined) {
        throw new BadRequestError(
          "Seats may only be selected for numbered tickets",
        );
      }

      return {
        ticketType,
        quantity: item.quantity,
        seatIds,
        subtotalCents: ticketType.price_cents * item.quantity,
      };
    });

    const totalCents = preparedItems.reduce(
      (total, item) => total + item.subtotalCents,
      0,
    );
    const expiresAt = new Date(
      now + env.ORDER_TTL_MINUTES * 60_000,
    ).toISOString();
    const orderId = randomUUID();

    const reserveInventory = db.prepare(
      `UPDATE ticket_type
          SET available_quantity = available_quantity - ?,
              updated_at = ?
        WHERE id = ? AND available_quantity >= ?`,
    );
    for (const item of preparedItems) {
      const update = reserveInventory.run(
        item.quantity,
        nowIso,
        item.ticketType.id,
        item.quantity,
      );
      if (update.changes === 0) throw new ConflictError("sold out");
    }

    db.prepare(
      `INSERT INTO orders (id, user_id, event_id, total_cents, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
    ).run(orderId, userId, input.eventId, totalCents, expiresAt, nowIso);

    const insertOrderItem = db.prepare(
      `INSERT INTO order_items (
         id, order_id, ticket_type_id, quantity, unit_price_cents, subtotal_cents
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const insertTicket = db.prepare(
      `INSERT INTO tickets (
         id, order_item_id, event_id, seat_id, unique_code, status
       ) VALUES (?, ?, ?, ?, ?, 'reserved')`,
    );
    const responseItems = [];
    for (const item of preparedItems) {
      const orderItemId = randomUUID();
      insertOrderItem.run(
        orderItemId,
        orderId,
        item.ticketType.id,
        item.quantity,
        item.ticketType.price_cents,
        item.subtotalCents,
      );
      const responseTickets = [];
      for (let index = 0; index < item.quantity; index += 1) {
        const ticketId = randomUUID();
        const uniqueCode = randomUUID();
        const seatId = item.seatIds[index] ?? null;
        insertTicket.run(
          ticketId,
          orderItemId,
          input.eventId,
          seatId,
          uniqueCode,
        );
        responseTickets.push({
          id: ticketId,
          eventId: input.eventId,
          seatId,
          uniqueCode,
          status: "reserved",
        });
      }
      responseItems.push({
        id: orderItemId,
        ticketTypeId: item.ticketType.id,
        quantity: item.quantity,
        unitPriceCents: item.ticketType.price_cents,
        subtotalCents: item.subtotalCents,
        tickets: responseTickets,
      });
    }

    const paymentId = randomUUID();
    db.prepare(
      `INSERT INTO payments (id, order_id, amount_cents, status, provider)
       VALUES (?, ?, ?, 'pending', 'mock')`,
    ).run(paymentId, orderId, totalCents);

    return {
      id: orderId,
      eventId: input.eventId,
      totalCents,
      status: "pending",
      expiresAt,
      createdAt: nowIso,
      items: responseItems,
      payment: {
        id: paymentId,
        amountCents: totalCents,
        currency: "usd",
        status: "pending",
      },
    };
  },
);

export function createOrder(userId: string, input: CreateOrderInput) {
  try {
    return createOrderTransaction.immediate(userId, input);
  } catch (error) {
    if (isLiveSeatUniqueConstraint(error)) {
      throw new ConflictError(
        "One or more selected seats are no longer available",
      );
    }
    throw error;
  }
}

const confirmPaymentTransaction = db.transaction(
  (userId: string, orderId: string) => {
    const order = db
      .prepare("SELECT status FROM orders WHERE id = ? AND user_id = ?")
      .get(orderId, userId) as { status: string } | undefined;
    if (!order) throw new NotFoundError("Order not found");
    if (order.status !== "pending") {
      throw new ConflictError("Only pending orders can be confirmed");
    }

    const payment = db
      .prepare(
        `SELECT id, status FROM payments
          WHERE order_id = ?
          ORDER BY created_at, id
          LIMIT 1`,
      )
      .get(orderId) as { id: string; status: string } | undefined;
    if (!payment) throw new NotFoundError("Payment not found");
    if (payment.status !== "pending") {
      throw new ConflictError("Only pending payments can be confirmed");
    }

    const now = new Date().toISOString();
    const paymentUpdate = db
      .prepare(
        `UPDATE payments
            SET status = 'completed', paid_at = ?, updated_at = ?
          WHERE id = ? AND status = 'pending'`,
      )
      .run(now, now, payment.id);
    if (paymentUpdate.changes !== 1) {
      throw new ConflictError("Payment is no longer pending");
    }

    const orderUpdate = db
      .prepare(
        `UPDATE orders
            SET status = 'confirmed', paid_at = ?, expires_at = NULL, updated_at = ?
          WHERE id = ? AND user_id = ? AND status = 'pending'`,
      )
      .run(now, now, orderId, userId);
    if (orderUpdate.changes !== 1) {
      throw new ConflictError("Order is no longer pending");
    }

    db.prepare(
      `UPDATE tickets
          SET status = 'active', updated_at = ?
        WHERE status = 'reserved'
          AND order_item_id IN (SELECT id FROM order_items WHERE order_id = ?)`,
    ).run(now, orderId);
  },
);

export function confirmPayment(userId: string, orderId: string): void {
  confirmPaymentTransaction.immediate(userId, orderId);
}

const failPaymentTransaction = db.transaction(
  (userId: string, orderId: string) => {
    const order = db
      .prepare("SELECT status FROM orders WHERE id = ? AND user_id = ?")
      .get(orderId, userId) as { status: string } | undefined;
    if (!order) throw new NotFoundError("Order not found");
    if (order.status !== "pending") {
      throw new ConflictError("Only pending orders can be cancelled");
    }

    const payment = db
      .prepare(
        `SELECT id, status FROM payments
          WHERE order_id = ?
          ORDER BY created_at, id
          LIMIT 1`,
      )
      .get(orderId) as { id: string; status: string } | undefined;
    if (!payment) throw new NotFoundError("Payment not found");
    if (payment.status !== "pending") {
      throw new ConflictError("Only pending payments can be failed");
    }

    const now = new Date().toISOString();
    const paymentUpdate = db
      .prepare(
        `UPDATE payments
            SET status = 'failed', failure_reason = ?, updated_at = ?
          WHERE id = ? AND status = 'pending'`,
      )
      .run("Mock payment was marked as failed", now, payment.id);
    if (paymentUpdate.changes !== 1) {
      throw new ConflictError("Payment is no longer pending");
    }

    const orderUpdate = db
      .prepare(
        `UPDATE orders
            SET status = 'cancelled', expires_at = NULL, updated_at = ?
          WHERE id = ? AND user_id = ? AND status = 'pending'`,
      )
      .run(now, orderId, userId);
    if (orderUpdate.changes !== 1) {
      throw new ConflictError("Order is no longer pending");
    }

    const orderItems = db
      .prepare(
        `SELECT ticket_type_id, SUM(quantity) AS quantity
           FROM order_items
          WHERE order_id = ?
          GROUP BY ticket_type_id`,
      )
      .all(orderId) as Array<{ ticket_type_id: string; quantity: number }>;
    const restoreInventory = db.prepare(
      `UPDATE ticket_type
          SET available_quantity = MIN(total_quantity, available_quantity + ?),
              updated_at = ?
        WHERE id = ?`,
    );
    for (const item of orderItems) {
      restoreInventory.run(item.quantity, now, item.ticket_type_id);
    }

    db.prepare(
      `UPDATE tickets
          SET status = 'cancelled', cancelled_at = ?, updated_at = ?
        WHERE status = 'reserved'
          AND order_item_id IN (SELECT id FROM order_items WHERE order_id = ?)`,
    ).run(now, now, orderId);
  },
);

export function failPayment(userId: string, orderId: string): void {
  failPaymentTransaction.immediate(userId, orderId);
}

type OrderRow = {
  id: string;
  event_id: string;
  total_cents: number;
  status: string;
  expires_at: string | null;
  created_at: string;
};

function serializeOrder(row: OrderRow) {
  return {
    id: row.id,
    eventId: row.event_id,
    totalCents: row.total_cents,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

export function listOrders(userId: string) {
  const rows = db
    .prepare(
      `SELECT id, event_id, total_cents, status, expires_at, created_at
         FROM orders
        WHERE user_id = ?
        ORDER BY created_at DESC, id DESC`,
    )
    .all(userId) as OrderRow[];
  return rows.map(serializeOrder);
}

export function getOrder(userId: string, orderId: string) {
  const row = db
    .prepare(
      `SELECT id, event_id, total_cents, status, expires_at, created_at
         FROM orders
        WHERE id = ? AND user_id = ?`,
    )
    .get(orderId, userId) as OrderRow | undefined;
  if (!row) throw new NotFoundError("Order not found");

  const items = db
    .prepare(
      `SELECT oi.id, oi.ticket_type_id, oi.quantity, oi.unit_price_cents,
              oi.subtotal_cents
         FROM order_items oi
        WHERE oi.order_id = ?
        ORDER BY oi.created_at, oi.id`,
    )
    .all(orderId) as Array<{
    id: string;
    ticket_type_id: string;
    quantity: number;
    unit_price_cents: number;
    subtotal_cents: number;
  }>;

  const listTickets = db.prepare(
    `SELECT id, event_id, seat_id, unique_code, status
       FROM tickets
      WHERE order_item_id = ?
      ORDER BY created_at, id`,
  );

  const payment = db
    .prepare(
      `SELECT id, amount_cents, currency, status
         FROM payments
        WHERE order_id = ?
        ORDER BY created_at, id
        LIMIT 1`,
    )
    .get(orderId) as
    | { id: string; amount_cents: number; currency: string; status: string }
    | undefined;

  return {
    ...serializeOrder(row),
    items: items.map((item) => ({
      id: item.id,
      ticketTypeId: item.ticket_type_id,
      quantity: item.quantity,
      unitPriceCents: item.unit_price_cents,
      subtotalCents: item.subtotal_cents,
      tickets: (
        listTickets.all(item.id) as Array<{
          id: string;
          event_id: string;
          seat_id: string | null;
          unique_code: string;
          status: string;
        }>
      ).map((ticket) => ({
        id: ticket.id,
        eventId: ticket.event_id,
        seatId: ticket.seat_id,
        uniqueCode: ticket.unique_code,
        status: ticket.status,
      })),
    })),
    payment: payment
      ? {
          id: payment.id,
          amountCents: payment.amount_cents,
          currency: payment.currency,
          status: payment.status,
        }
      : null,
  };
}
