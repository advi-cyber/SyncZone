import mongoose from 'mongoose';
import {
  ActivityLog,
  type ActivityAction,
  type ActivityEntityType,
} from '../models/ActivityLog';
import type { WorkspaceRole } from '../models/WorkspaceMember';
import { emitActivityCreated } from '../socket/emitter';
import { getAuthorizedProject } from './workspaceService';

interface PopulatedActor {
  _id: mongoose.Types.ObjectId;
  name: string;
  avatarColor?: string;
}

export interface ActivityLogDTO {
  id: string;
  workspaceId: string;
  projectId: string;
  taskId: string | null;
  actor: {
    id: string | null;
    name: string;
    avatarColor: string;
  };
  action: ActivityAction;
  entityType: ActivityEntityType;
  entityId: string;
  summary: string;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: Date;
}

const DELETED_ACTOR = {
  id: null,
  name: 'Deleted user',
  avatarColor: '#64748B',
};

const BLOCKED_META_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'tokenhash',
  'secret',
  'cookie',
  'jwt',
  'authorization',
]);

function sanitizeMetadata(
  raw?: Record<string, unknown>
): Record<string, string | number | boolean | null> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, string | number | boolean | null> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= 12) break;
    if (BLOCKED_META_KEYS.has(key.toLowerCase())) continue;
    if (value === null || typeof value === 'boolean' || typeof value === 'number') {
      result[key] = value;
      count += 1;
    } else if (typeof value === 'string') {
      result[key] = value.slice(0, 160);
      count += 1;
    }
  }
  return result;
}

export interface RecordActivityInput {
  workspaceId: string;
  projectId: string;
  taskId?: string | null;
  actorId: string;
  action: ActivityAction;
  entityType: ActivityEntityType;
  entityId: string;
  summary: string;
  metadata?: Record<string, unknown>;
}

export async function recordActivity(input: RecordActivityInput): Promise<void> {
  const created = await ActivityLog.create({
    workspaceId: input.workspaceId,
    projectId: input.projectId,
    taskId: input.taskId ?? null,
    actorId: input.actorId,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    summary: input.summary.trim().slice(0, 300),
    metadata: sanitizeMetadata(input.metadata),
  });

  const populated = await ActivityLog.findById(created._id)
    .populate<{ actorId: PopulatedActor | null }>('actorId', 'name avatarColor')
    .lean();

  if (populated) {
    const actorObj =
      populated.actorId && typeof populated.actorId === 'object' && 'name' in populated.actorId
        ? populated.actorId
        : null;
    emitActivityCreated(input.workspaceId, input.projectId, input.actorId, {
      id: populated._id.toString(),
      workspaceId: populated.workspaceId.toString(),
      projectId: populated.projectId.toString(),
      taskId: populated.taskId ? populated.taskId.toString() : null,
      actor: actorObj
        ? {
            id: actorObj._id.toString(),
            name: actorObj.name,
            avatarColor: actorObj.avatarColor ?? '#2563EB',
          }
        : DELETED_ACTOR,
      action: populated.action,
      entityType: populated.entityType,
      entityId: populated.entityId.toString(),
      summary: populated.summary,
      metadata: sanitizeMetadata(populated.metadata as Record<string, unknown> | undefined),
      createdAt: populated.createdAt,
    });
  }
}

export async function listProjectActivity(
  workspaceId: string,
  projectId: string,
  actor: { id: string; role: WorkspaceRole },
  options: { limit?: number; before?: string } = {}
): Promise<{ activities: ActivityLogDTO[]; nextCursor: string | null }> {
  await getAuthorizedProject(workspaceId, projectId, actor);

  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const query: Record<string, unknown> = { workspaceId, projectId };
  if (options.before) {
    query.createdAt = { $lt: new Date(options.before) };
  }

  const rows = await ActivityLog.find(query)
    .populate<{ actorId: PopulatedActor | null }>('actorId', 'name avatarColor')
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor =
    hasMore && pageRows.length > 0
      ? pageRows[pageRows.length - 1].createdAt.toISOString()
      : null;

  const activities: ActivityLogDTO[] = pageRows.map((row) => {
    const actorObj =
      row.actorId && typeof row.actorId === 'object' && 'name' in row.actorId
        ? row.actorId
        : null;

    return {
      id: row._id.toString(),
      workspaceId: row.workspaceId.toString(),
      projectId: row.projectId.toString(),
      taskId: row.taskId ? row.taskId.toString() : null,
      actor: actorObj
        ? {
            id: actorObj._id.toString(),
            name: actorObj.name,
            avatarColor: actorObj.avatarColor ?? '#2563EB',
          }
        : DELETED_ACTOR,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId.toString(),
      summary: row.summary,
      metadata: sanitizeMetadata(row.metadata as Record<string, unknown> | undefined),
      createdAt: row.createdAt,
    };
  });

  return { activities, nextCursor };
}
