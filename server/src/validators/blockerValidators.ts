import { z } from 'zod';
import { objectIdSchema } from './collabValidators';

const severitySchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
const statusFilterSchema = z.enum(['OPEN', 'RESOLVED', 'ALL']);

export const createBlockerSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, 'Blocker reason must be at least 5 characters.')
    .max(500, 'Blocker reason must be at most 500 characters.'),
  severity: severitySchema.optional().default('MEDIUM'),
});

export const updateBlockerSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(5, 'Blocker reason must be at least 5 characters.')
      .max(500, 'Blocker reason must be at most 500 characters.')
      .optional(),
    severity: severitySchema.optional(),
  })
  .refine((data) => data.reason !== undefined || data.severity !== undefined, {
    message: 'Provide at least a reason or severity to update.',
  });

export const resolveBlockerSchema = z.object({
  resolutionNote: z
    .string()
    .trim()
    .max(500, 'Resolution note must be at most 500 characters.')
    .optional()
    .default(''),
});

export const projectBlockersQuerySchema = z.object({
  status: statusFilterSchema.optional().default('OPEN'),
  severity: severitySchema.optional(),
  taskId: objectIdSchema.optional(),
});

export const workspaceBlockersQuerySchema = z.object({
  status: statusFilterSchema.optional().default('OPEN'),
  severity: severitySchema.optional(),
  projectId: objectIdSchema.optional(),
});
