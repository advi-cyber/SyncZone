import { z } from 'zod';

const dateKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format.');

export const createStandupSchema = z.object({
  yesterday: z
    .string()
    .trim()
    .min(1, 'Please share what you accomplished yesterday.')
    .max(2000, 'Yesterday update must be at most 2000 characters.'),
  today: z
    .string()
    .trim()
    .min(1, 'Please share what you are planning today.')
    .max(2000, 'Today update must be at most 2000 characters.'),
  blockers: z
    .string()
    .trim()
    .max(2000, 'Blockers must be at most 2000 characters.')
    .optional()
    .default(''),
});

export const updateStandupSchema = z
  .object({
    yesterday: z
      .string()
      .trim()
      .min(1, 'Yesterday update cannot be empty.')
      .max(2000, 'Yesterday update must be at most 2000 characters.')
      .optional(),
    today: z
      .string()
      .trim()
      .min(1, 'Today update cannot be empty.')
      .max(2000, 'Today update must be at most 2000 characters.')
      .optional(),
    blockers: z
      .string()
      .trim()
      .max(2000, 'Blockers must be at most 2000 characters.')
      .optional(),
  })
  .refine(
    (data) =>
      data.yesterday !== undefined || data.today !== undefined || data.blockers !== undefined,
    { message: 'Provide at least one standup field to update.' }
  );

export const standupDateQuerySchema = z.object({
  date: dateKeySchema.optional(),
});

export const standupHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(30).default(7),
  before: dateKeySchema.optional(),
});
