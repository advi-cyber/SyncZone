import { z } from 'zod';
import { objectIdSchema } from './collabValidators';

export const workloadQuerySchema = z.object({
  projectId: objectIdSchema.optional(),
});

export const reassignTaskSchema = z.object({
  projectId: objectIdSchema,
  taskId: objectIdSchema,
  fromAssigneeId: objectIdSchema.nullable(),
  toAssigneeId: objectIdSchema,
  expectedUpdatedAt: z
    .string({
      required_error: 'expectedUpdatedAt is required to prevent stale reassignments.',
    })
    .datetime({ offset: true })
    .or(z.string().datetime()),
});
