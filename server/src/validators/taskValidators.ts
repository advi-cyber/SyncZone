import { z } from 'zod';

const optionalDateSchema = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
  .optional()
  .nullable();

export const createTaskSchema = z.object({
  title: z
    .string()
    .trim()
    .min(2, 'Task title must be at least 2 characters.')
    .max(140, 'Task title must be at most 140 characters.'),
  description: z
    .string()
    .trim()
    .max(2000, 'Description must be at most 2000 characters.')
    .optional()
    .default(''),
  status: z.enum(['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE']).optional().default('TODO'),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional().default('MEDIUM'),
  assigneeId: z.string().min(1).optional().nullable().default(null),
  dueDate: optionalDateSchema.default(null),
});

export const updateTaskSchema = z.object({
  title: z
    .string()
    .trim()
    .min(2, 'Task title must be at least 2 characters.')
    .max(140, 'Task title must be at most 140 characters.')
    .optional(),
  description: z
    .string()
    .trim()
    .max(2000, 'Description must be at most 2000 characters.')
    .optional(),
  status: z.enum(['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE']).optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
  assigneeId: z.string().min(1).optional().nullable(),
  dueDate: optionalDateSchema,
  position: z.number().int().min(0).max(100000).optional(),
});
