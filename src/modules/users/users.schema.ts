import { z } from "zod";

export const listUsersSchema = z.object({
  query: z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  }),
});

export const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(255).optional(),
    phone: z.string().trim().max(30).nullable().optional(),
  })
  .refine((profile) => Object.keys(profile).length > 0, {
    message: "At least one profile field must be provided",
  });

export type ListUsersFilters = z.infer<typeof listUsersSchema>["query"];
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
