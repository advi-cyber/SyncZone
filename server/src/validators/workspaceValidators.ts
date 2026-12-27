import { z } from 'zod';
import { isValidIanaTimezone } from '../utils/timezone';

const timezoneSchema = z
  .string()
  .trim()
  .min(1, 'Timezone is required.')
  .max(64, 'Timezone identifier is too long.')
  .refine(isValidIanaTimezone, 'Please provide a valid IANA timezone (e.g., UTC, Asia/Kolkata).');

const optionalDateSchema = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
  .optional()
  .nullable();

export const createWorkspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Workspace name must be at least 2 characters.')
    .max(80, 'Workspace name must be at most 80 characters.'),
  description: z
    .string()
    .trim()
    .max(300, 'Description must be at most 300 characters.')
    .optional()
    .default(''),
  timezone: timezoneSchema.optional().default('UTC'),
});

export const updateWorkspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Workspace name must be at least 2 characters.')
    .max(80, 'Workspace name must be at most 80 characters.'),
  description: z
    .string()
    .trim()
    .max(300, 'Description must be at most 300 characters.')
    .optional()
    .default(''),
  timezone: timezoneSchema.optional(),
});

export const createProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Project name must be at least 2 characters.')
    .max(100, 'Project name must be at most 100 characters.'),
  description: z
    .string()
    .trim()
    .max(500, 'Description must be at most 500 characters.')
    .optional()
    .default(''),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional().default('MEDIUM'),
  startDate: optionalDateSchema.default(null),
  endDate: optionalDateSchema.default(null),
  memberIds: z.array(z.string().min(1)).optional(),
});

export const updateProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Project name must be at least 2 characters.')
    .max(100, 'Project name must be at most 100 characters.')
    .optional(),
  description: z.string().trim().max(500, 'Description must be at most 500 characters.').optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  startDate: optionalDateSchema,
  endDate: optionalDateSchema,
  memberIds: z.array(z.string().min(1)).optional(),
});

export const archiveProjectSchema = z.object({
  archived: z.boolean(),
});

export const switchWorkspaceSchema = z.object({
  workspaceId: z.string().min(1, 'Workspace ID is required.'),
});

export const createInvitationSchema = z.object({
  email: z.string().trim().toLowerCase().email('Please enter a valid email address.').max(160),
  role: z.enum(['ADMIN', 'MEMBER']).default('MEMBER'),
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(32, 'Invalid invitation token.'),
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(['ADMIN', 'MEMBER']),
});
