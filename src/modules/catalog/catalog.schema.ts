import { z } from "zod";

const uuid = z.uuid();
const nullableText = (max: number) =>
  z.string().trim().max(max).nullable().optional();

export const eventTypeParamsSchema = z.object({
  params: z.object({ id: uuid }),
});

export const createEventTypeSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(100),
    description: nullableText(2000),
  }),
});

export const updateEventTypeSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      name: z.string().trim().min(1).max(100).optional(),
      description: nullableText(2000),
    })
    .refine(
      (body) => Object.keys(body).length > 0,
      "At least one field is required",
    ),
});

export const createPlaceSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(200),
    address: nullableText(500),
    city: nullableText(120),
    capacity: z.number().int().positive().nullable().optional(),
  }),
});

const seatSchema = z.object({
  section: z.string().trim().min(1).max(80),
  row: z.string().trim().min(1).max(40),
  seatNumber: z.string().trim().min(1).max(40),
});

export const bulkCreateSeatsSchema = z.object({
  params: z.object({ placeId: uuid }),
  body: z.object({ seats: z.array(seatSchema).min(1).max(5000) }),
});

const eventFields = {
  title: z.string().trim().min(1).max(200),
  description: nullableText(10000),
  imageUrl: z.string().url().max(2000).nullable().optional(),
  capacity: z.number().int().positive().nullable().optional(),
  placeId: uuid,
  eventTypeId: uuid,
  startDate: z.string().datetime({ offset: true }),
  finishDate: z.string().datetime({ offset: true }),
};

export const createEventSchema = z.object({
  body: z
    .object(eventFields)
    .refine(
      (body) => Date.parse(body.finishDate) >= Date.parse(body.startDate),
      "finishDate must be after startDate",
    ),
});

export const updateEventSchema = z.object({
  params: z.object({ id: uuid }),
  body: z
    .object({
      title: eventFields.title.optional(),
      description: eventFields.description,
      imageUrl: eventFields.imageUrl,
      capacity: eventFields.capacity,
      placeId: eventFields.placeId.optional(),
      eventTypeId: eventFields.eventTypeId.optional(),
      startDate: eventFields.startDate.optional(),
      finishDate: eventFields.finishDate.optional(),
    })
    .refine(
      (body) => Object.keys(body).length > 0,
      "At least one field is required",
    ),
});

const ticketTypeCommon = {
  name: z.string().trim().min(1).max(100),
  description: nullableText(2000),
  priceCents: z.number().int().min(0),
  startOfSale: z.string().datetime({ offset: true }).nullable().optional(),
  endOfSale: z.string().datetime({ offset: true }).nullable().optional(),
};

const seatIdsSchema = z
  .array(uuid)
  .min(1)
  .max(5000)
  .refine(
    (ids) => new Set(ids).size === ids.length,
    "seatIds must not contain duplicates",
  );

export const createTicketTypeSchema = z.object({
  params: z.object({ eventId: uuid }),
  body: z.discriminatedUnion("admissionType", [
    z.object({
      ...ticketTypeCommon,
      admissionType: z.literal("no assigned seat"),
      totalQuantity: z.number().int().min(0),
    }),
    z.object({
      ...ticketTypeCommon,
      admissionType: z.literal("numbered seat"),
      seatIds: seatIdsSchema,
    }),
  ]),
});

export const eventIdParamsSchema = z.object({ params: z.object({ id: uuid }) });

export const ticketSeatMapSchema = z.object({
  params: z.object({ id: uuid }),
  query: z.object({ ticketTypeId: uuid }),
});

export const listEventsSchema = z.object({
  query: z.object({
    type: z.string().trim().min(1).max(100).optional(),
    city: z.string().trim().min(1).max(120).optional(),
    date: z.iso.date().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

export type CreateEventTypeInput = z.infer<
  typeof createEventTypeSchema
>["body"];
export type UpdateEventTypeInput = z.infer<
  typeof updateEventTypeSchema
>["body"];
export type CreatePlaceInput = z.infer<typeof createPlaceSchema>["body"];
export type CreateEventInput = z.infer<typeof createEventSchema>["body"];
export type UpdateEventInput = z.infer<typeof updateEventSchema>["body"];
export type CreateTicketTypeInput = z.infer<
  typeof createTicketTypeSchema
>["body"];
export type ListEventsFilters = z.infer<typeof listEventsSchema>["query"];
