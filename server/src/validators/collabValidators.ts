import { z } from 'zod';

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

export const objectIdSchema = z.string().regex(objectIdRegex, 'Invalid identifier format.');

export const createCommentSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, 'Comment cannot be empty.')
    .max(2000, 'Comment must be at most 2000 characters.'),
  mentionedUserIds: z
    .array(objectIdSchema)
    .max(20, 'You can mention at most 20 members in one comment.')
    .optional()
    .default([]),
});

export const notificationQuerySchema = z.object({
  workspaceId: objectIdSchema.optional(),
  unreadOnly: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z
    .string()
    .datetime({ offset: true })
    .or(z.string().datetime())
    .optional(),
});

export const markAllNotificationsReadSchema = z.object({
  workspaceId: objectIdSchema.optional(),
});

export const activityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z
    .string()
    .datetime({ offset: true })
    .or(z.string().datetime())
    .optional(),
});

export const socketWorkspaceRoomSchema = z.object({
  workspaceId: objectIdSchema,
});

export const socketProjectRoomSchema = z.object({
  workspaceId: objectIdSchema,
  projectId: objectIdSchema,
});
