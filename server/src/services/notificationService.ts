import mongoose from 'mongoose';
import { Notification, type NotificationType } from '../models/Notification';
import { WorkspaceMember } from '../models/WorkspaceMember';
import { emitNotificationNew, emitNotificationUpdated } from '../socket/emitter';
import { AppError } from '../utils/AppError';

interface PopulatedActor {
  _id: mongoose.Types.ObjectId;
  name: string;
  avatarColor?: string;
}

export interface NotificationDTO {
  id: string;
  workspaceId: string;
  type: NotificationType;
  title: string;
  message: string;
  projectId: string | null;
  taskId: string | null;
  actor: {
    id: string | null;
    name: string;
    avatarColor: string;
  };
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
}

const DELETED_ACTOR = {
  id: null,
  name: 'Deleted user',
  avatarColor: '#64748B',
};

const TYPE_PRIORITY: Record<NotificationType, number> = {
  MENTION: 6,
  DEADLINE_RISK: 5,
  BLOCKER_REPORTED: 5,
  TASK_ASSIGNED: 4,
  DECISION_RECORDED: 3,
  BLOCKER_RESOLVED: 3,
  COMMENT_ADDED: 3,
  STANDUP_SUBMITTED: 2,
  TASK_UPDATED: 2,
  PROJECT_UPDATED: 1,
};

export interface CreateNotificationInput {
  workspaceId: string;
  recipientId: string;
  actorId: string;
  type: NotificationType;
  title: string;
  message: string;
  projectId?: string | null;
  taskId?: string | null;
  dedupeKey?: string;
}

/**
 * Filter candidate recipients down to active workspace members who are allowed to access
 * the specified project (OWNER/ADMIN or explicitly in project.memberIds).
 */
export async function filterAuthorizedProjectRecipients(
  workspaceId: string,
  projectMemberIds: mongoose.Types.ObjectId[],
  candidateUserIds: string[],
  excludeUserId: string
): Promise<string[]> {
  const uniqueIds = Array.from(new Set(candidateUserIds)).filter(
    (id) => id && id !== excludeUserId && mongoose.isValidObjectId(id)
  );
  if (uniqueIds.length === 0) return [];

  const memberSet = new Set(projectMemberIds.map((id) => id.toString()));
  const memberships = await WorkspaceMember.find({
    workspaceId,
    userId: { $in: uniqueIds },
  })
    .select('userId role')
    .lean();

  return memberships
    .filter((m) => m.role === 'OWNER' || m.role === 'ADMIN' || memberSet.has(m.userId.toString()))
    .map((m) => m.userId.toString());
}

export async function createNotification(input: CreateNotificationInput): Promise<void> {
  // Never notify a user about their own action.
  if (input.recipientId === input.actorId) return;
  if (!mongoose.isValidObjectId(input.recipientId)) return;

  try {
    const created = await Notification.create({
      workspaceId: input.workspaceId,
      recipientId: input.recipientId,
      actorId: input.actorId,
      type: input.type,
      title: input.title.trim().slice(0, 140),
      message: input.message.trim().slice(0, 400),
      projectId: input.projectId ?? null,
      taskId: input.taskId ?? null,
      ...(input.dedupeKey ? { dedupeKey: input.dedupeKey.slice(0, 200) } : {}),
      isRead: false,
      readAt: null,
    });

    const [populated, unreadCount] = await Promise.all([
      Notification.findById(created._id)
        .populate<{ actorId: PopulatedActor | null }>('actorId', 'name avatarColor')
        .lean(),
      Notification.countDocuments({ recipientId: input.recipientId, isRead: false }),
    ]);

    if (populated) {
      const actorObj =
        populated.actorId && typeof populated.actorId === 'object' && 'name' in populated.actorId
          ? populated.actorId
          : null;
      emitNotificationNew(
        input.workspaceId,
        input.recipientId,
        input.actorId,
        {
          id: populated._id.toString(),
          workspaceId: populated.workspaceId.toString(),
          type: populated.type,
          title: populated.title,
          message: populated.message,
          projectId: populated.projectId ? populated.projectId.toString() : null,
          taskId: populated.taskId ? populated.taskId.toString() : null,
          actor: actorObj
            ? {
                id: actorObj._id.toString(),
                name: actorObj.name,
                avatarColor: actorObj.avatarColor ?? '#2563EB',
              }
            : DELETED_ACTOR,
          isRead: populated.isRead,
          readAt: populated.readAt,
          createdAt: populated.createdAt,
        },
        unreadCount
      );
    }
  } catch (err) {
    // Ignore duplicate notification errors enforced by (recipientId, dedupeKey).
    if ((err as { code?: number } | null)?.code !== 11000) {
      throw err;
    }
  }
}

/**
 * Deduplicates notifications per recipient in memory (keeping the highest-priority type
 * when e.g. a user is both @mentioned and the task assignee on the same event), then writes them.
 */
export async function createNotifications(inputs: CreateNotificationInput[]): Promise<void> {
  const bestByRecipient = new Map<string, CreateNotificationInput>();
  for (const item of inputs) {
    if (!item.recipientId || item.recipientId === item.actorId) continue;
    const existing = bestByRecipient.get(item.recipientId);
    if (!existing || TYPE_PRIORITY[item.type] > TYPE_PRIORITY[existing.type]) {
      bestByRecipient.set(item.recipientId, item);
    }
  }

  for (const item of bestByRecipient.values()) {
    await createNotification(item);
  }
}

export async function listUserNotifications(
  userId: string,
  options: {
    workspaceId?: string;
    unreadOnly?: boolean;
    limit?: number;
    before?: string;
  } = {}
): Promise<{ notifications: NotificationDTO[]; unreadCount: number; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const query: Record<string, unknown> = { recipientId: userId };
  const unreadQuery: Record<string, unknown> = { recipientId: userId, isRead: false };

  if (options.workspaceId) {
    query.workspaceId = options.workspaceId;
    unreadQuery.workspaceId = options.workspaceId;
  }
  if (options.unreadOnly) {
    query.isRead = false;
  }
  if (options.before) {
    query.createdAt = { $lt: new Date(options.before) };
  }

  const [rows, unreadCount] = await Promise.all([
    Notification.find(query)
      .populate<{ actorId: PopulatedActor | null }>('actorId', 'name avatarColor')
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean(),
    Notification.countDocuments(unreadQuery),
  ]);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor =
    hasMore && pageRows.length > 0
      ? pageRows[pageRows.length - 1].createdAt.toISOString()
      : null;

  const notifications: NotificationDTO[] = pageRows.map((row) => {
    const actorObj =
      row.actorId && typeof row.actorId === 'object' && 'name' in row.actorId
        ? row.actorId
        : null;

    return {
      id: row._id.toString(),
      workspaceId: row.workspaceId.toString(),
      type: row.type,
      title: row.title,
      message: row.message,
      projectId: row.projectId ? row.projectId.toString() : null,
      taskId: row.taskId ? row.taskId.toString() : null,
      actor: actorObj
        ? {
            id: actorObj._id.toString(),
            name: actorObj.name,
            avatarColor: actorObj.avatarColor ?? '#2563EB',
          }
        : DELETED_ACTOR,
      isRead: row.isRead,
      readAt: row.readAt,
      createdAt: row.createdAt,
    };
  });

  return { notifications, unreadCount, nextCursor };
}

export async function markNotificationRead(
  userId: string,
  notificationId: string
): Promise<{ notification: NotificationDTO; unreadCount: number }> {
  if (!mongoose.isValidObjectId(notificationId)) {
    throw new AppError('Invalid notification ID.', 400, 'INVALID_NOTIFICATION_ID');
  }

  const now = new Date();
  const existing = await Notification.findOne({ _id: notificationId, recipientId: userId });
  if (!existing) {
    throw new AppError('Notification not found.', 404, 'NOTIFICATION_NOT_FOUND');
  }

  if (!existing.isRead) {
    existing.isRead = true;
    existing.readAt = now;
    await existing.save();
  }

  const [populated, unreadCount] = await Promise.all([
    Notification.findById(existing._id)
      .populate<{ actorId: PopulatedActor | null }>('actorId', 'name avatarColor')
      .lean(),
    Notification.countDocuments({ recipientId: userId, isRead: false }),
  ]);

  const row = populated!;
  const actorObj =
    row.actorId && typeof row.actorId === 'object' && 'name' in row.actorId
      ? row.actorId
      : null;

  emitNotificationUpdated(row.workspaceId.toString(), userId, {
    notificationId: row._id.toString(),
    unreadCount,
  });

  return {
    notification: {
      id: row._id.toString(),
      workspaceId: row.workspaceId.toString(),
      type: row.type,
      title: row.title,
      message: row.message,
      projectId: row.projectId ? row.projectId.toString() : null,
      taskId: row.taskId ? row.taskId.toString() : null,
      actor: actorObj
        ? {
            id: actorObj._id.toString(),
            name: actorObj.name,
            avatarColor: actorObj.avatarColor ?? '#2563EB',
          }
        : DELETED_ACTOR,
      isRead: row.isRead,
      readAt: row.readAt,
      createdAt: row.createdAt,
    },
    unreadCount,
  };
}

export async function markAllNotificationsRead(
  userId: string,
  workspaceId?: string
): Promise<{ modifiedCount: number; unreadCount: number }> {
  const filter: Record<string, unknown> = { recipientId: userId, isRead: false };
  if (workspaceId) {
    if (!mongoose.isValidObjectId(workspaceId)) {
      throw new AppError('Invalid workspace ID.', 400, 'INVALID_WORKSPACE_ID');
    }
    filter.workspaceId = workspaceId;
  }

  const result = await Notification.updateMany(filter, {
    $set: { isRead: true, readAt: new Date() },
  });

  const unreadCount = await Notification.countDocuments({
    recipientId: userId,
    isRead: false,
    ...(workspaceId ? { workspaceId } : {}),
  });

  emitNotificationUpdated(workspaceId ?? 'all', userId, {
    allRead: true,
    unreadCount,
  });

  return { modifiedCount: result.modifiedCount, unreadCount };
}
