import { z } from 'zod';
import { objectIdSchema } from './collabValidators';

const decisionStatusSchema = z.enum(['ACTIVE', 'SUPERSEDED']);
const riskLevelSchema = z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']);

export const createDecisionSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Decision title must be at least 3 characters.')
    .max(160, 'Decision title must be at most 160 characters.'),
  context: z
    .string()
    .trim()
    .min(5, 'Context must be at least 5 characters.')
    .max(2000, 'Context must be at most 2000 characters.'),
  optionsConsidered: z
    .string()
    .trim()
    .max(2000, 'Options considered must be at most 2000 characters.')
    .optional()
    .default(''),
  finalDecision: z
    .string()
    .trim()
    .min(3, 'Final decision must be at least 3 characters.')
    .max(2000, 'Final decision must be at most 2000 characters.'),
  reasoning: z
    .string()
    .trim()
    .max(2000, 'Reasoning must be at most 2000 characters.')
    .optional()
    .default(''),
  projectId: objectIdSchema.nullable().optional().default(null),
  status: decisionStatusSchema.optional().default('ACTIVE'),
});

export const updateDecisionSchema = z
  .object({
    expectedVersion: z
      .number({ required_error: 'expectedVersion is required to preserve revision history.' })
      .int()
      .min(1),
    title: z
      .string()
      .trim()
      .min(3, 'Decision title must be at least 3 characters.')
      .max(160, 'Decision title must be at most 160 characters.')
      .optional(),
    context: z
      .string()
      .trim()
      .min(5, 'Context must be at least 5 characters.')
      .max(2000, 'Context must be at most 2000 characters.')
      .optional(),
    optionsConsidered: z
      .string()
      .trim()
      .max(2000, 'Options considered must be at most 2000 characters.')
      .optional(),
    finalDecision: z
      .string()
      .trim()
      .min(3, 'Final decision must be at least 3 characters.')
      .max(2000, 'Final decision must be at most 2000 characters.')
      .optional(),
    reasoning: z
      .string()
      .trim()
      .max(2000, 'Reasoning must be at most 2000 characters.')
      .optional(),
    projectId: objectIdSchema.nullable().optional(),
    status: decisionStatusSchema.optional(),
  })
  .refine(
    (d) =>
      d.title !== undefined ||
      d.context !== undefined ||
      d.optionsConsidered !== undefined ||
      d.finalDecision !== undefined ||
      d.reasoning !== undefined ||
      d.projectId !== undefined ||
      d.status !== undefined,
    { message: 'Provide at least one decision field to update.' }
  );

export const decisionQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  projectId: z.union([z.literal('workspace'), objectIdSchema]).optional(),
  status: z.enum(['ACTIVE', 'SUPERSEDED', 'ALL']).optional().default('ALL'),
});

export const riskQuerySchema = z.object({
  projectId: objectIdSchema.optional(),
  level: riskLevelSchema.optional(),
});

export const riskNotifySchema = z.object({
  projectId: objectIdSchema.optional(),
});
