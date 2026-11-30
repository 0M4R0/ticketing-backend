import { z } from "zod";

const uuid = z.uuid();

const orderItemSchema = z.object({
  ticketTypeId: uuid,
  quantity: z.number().int().positive().max(10),
  seatIds: z.array(uuid).min(1).max(10).optional(),
});

export const createOrderSchema = z.object({
  body: z
    .object({
      eventId: uuid,
      items: z.array(orderItemSchema).min(1).max(10),
    })
    .refine(
      ({ items }) =>
        new Set(items.map((item) => item.ticketTypeId)).size === items.length,
      "Each ticket type may only appear once",
    )
    .refine(
      ({ items }) => items.reduce((total, item) => total + item.quantity, 0) <= 10,
      "An order may contain at most 10 tickets",
    )
    .refine(
      ({ items }) => {
        const allSeatIds = items.flatMap((item) => item.seatIds ?? []);
        return new Set(allSeatIds).size === allSeatIds.length;
      },
      "A seat may only appear once in an order",
    ),
});

export const orderIdParamsSchema = z.object({
  params: z.object({ id: uuid }),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>["body"];
