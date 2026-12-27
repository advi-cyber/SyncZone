import { z } from 'zod';

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

export const addDependencySchema = z.object({
  dependsOnTaskId: z.string().regex(objectIdRegex, 'Invalid prerequisite task ID.'),
});
