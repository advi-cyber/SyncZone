import crypto from 'crypto';
import type { Server } from 'socket.io';
import type { ActivityLogDTO } from '../services/activityService';
import type { BlockerDTO } from '../services/blockerService';
import type { TaskCommentDTO } from '../services/commentService';
import type { DecisionDTO } from '../services/decisionService';
import type { NotificationDTO } from '../services/notificationService';
import type { StandupEntryDTO } from '../services/standupService';
import type { TaskDTO } from '../services/taskService';
import type { ProjectDTO } from '../services/workspaceService';
import { removePresence } from './presenceStore';

export interface SocketEventEnvelope<T> {
  eventId: string;
  occurredAt: string;
  workspaceId: string;
  projectId?: string;
  actorId?: string;
  data: T;
}

export type RealtimeEventName =
  | 'presence:update'
  | 'task:created'
  | 'task:updated'
  | 'task:deleted'
  | 'comment:created'
  | 'comment:deleted'
  | 'activity:created'
  | 'project:created'
  | 'project:updated'
  | 'notification:new'
  | 'notification:updated'
  | 'dependency:updated'
  | 'blocker:created'
  | 'blocker:updated'
  | 'blocker:resolved'
  | 'standup:submitted'
  | 'standup:updated'
  | 'decision:created'
  | 'decision:updated'
  | 'risk:updated';

let ioInstance: Server | null = null;

export function setSocketIO(io: Server | null): void {
  ioInstance = io;
}

export function getSocketIO(): Server | null {
  return ioInstance;
}

export function userRoom(userId: string): string {
  return `user:${userId}`;
}

export function workspaceRoom(workspaceId: string): string {
  return `workspace:${workspaceId}`;
}

export function projectRoom(projectId: string): string {
  return `project:${projectId}`;
}

function buildEnvelope<T>(params: {
  workspaceId: string;
  projectId?: string;
  actorId?: string;
  data: T;
}): SocketEventEnvelope<T> {
  return {
    eventId: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    workspaceId: params.workspaceId,
    ...(params.projectId ? { projectId: params.projectId } : {}),
    ...(params.actorId ? { actorId: params.actorId } : {}),
    data: params.data,
  };
}

export function emitPresenceUpdate(
  workspaceId: string,
  data: { userId: string; online: boolean; onlineUserIds: string[] }
): void {
  if (!ioInstance) return;
  ioInstance.to(workspaceRoom(workspaceId)).emit(
    'presence:update',
    buildEnvelope({ workspaceId, data })
  );
}

export function emitTaskCreated(
  workspaceId: string,
  projectId: string,
  actorId: string,
  task: TaskDTO
): void {
  if (!ioInstance) return;
  ioInstance.to(projectRoom(projectId)).emit(
    'task:created',
    buildEnvelope({ workspaceId, projectId, actorId, data: { task } })
  );
}

export function emitTaskUpdated(
  workspaceId: string,
  projectId: string,
  actorId: string,
  task: TaskDTO
): void {
  if (!ioInstance) return;
  ioInstance.to(projectRoom(projectId)).emit(
    'task:updated',
    buildEnvelope({ workspaceId, projectId, actorId, data: { task } })
  );
}

export function emitTaskDeleted(
  workspaceId: string,
  projectId: string,
  actorId: string,
  taskId: string
): void {
  if (!ioInstance) return;
  ioInstance.to(projectRoom(projectId)).emit(
    'task:deleted',
    buildEnvelope({ workspaceId, projectId, actorId, data: { taskId, projectId } })
  );
}

export function emitCommentCreated(
  workspaceId: string,
  projectId: string,
  actorId: string,
  taskId: string,
  comment: TaskCommentDTO
): void {
  if (!ioInstance) return;
  ioInstance.to(projectRoom(projectId)).emit(
    'comment:created',
    buildEnvelope({ workspaceId, projectId, actorId, data: { taskId, comment } })
  );
}

export function emitCommentDeleted(
  workspaceId: string,
  projectId: string,
  actorId: string,
  taskId: string,
  commentId: string
): void {
  if (!ioInstance) return;
  ioInstance.to(projectRoom(projectId)).emit(
    'comment:deleted',
    buildEnvelope({ workspaceId, projectId, actorId, data: { taskId, commentId } })
  );
}

export function emitActivityCreated(
  workspaceId: string,
  projectId: string,
  actorId: string,
  activity: ActivityLogDTO
): void {
  if (!ioInstance) return;
  ioInstance.to(projectRoom(projectId)).emit(
    'activity:created',
    buildEnvelope({ workspaceId, projectId, actorId, data: { activity } })
  );
}

/**
 * Emits project:created / project:updated ONLY to authorized users' personal rooms
 * (OWNER/ADMIN + project.memberIds), never to general workspace rooms, so private
 * project names/details cannot leak to unassigned MEMBERs.
 */
export function emitProjectEvent(
  eventName: 'project:created' | 'project:updated',
  workspaceId: string,
  actorId: string,
  project: ProjectDTO,
  authorizedUserIds: string[]
): void {
  if (!ioInstance || authorizedUserIds.length === 0) return;
  const envelope = buildEnvelope({
    workspaceId,
    projectId: project.id,
    actorId,
    data: { project },
  });
  const uniqueIds = Array.from(new Set(authorizedUserIds));
  for (const uid of uniqueIds) {
    ioInstance.to(userRoom(uid)).emit(eventName, envelope);
  }
}

export function emitNotificationNew(
  workspaceId: string,
  recipientId: string,
  actorId: string,
  notification: NotificationDTO,
  unreadCount: number
): void {
  if (!ioInstance) return;
  ioInstance.to(userRoom(recipientId)).emit(
    'notification:new',
    buildEnvelope({
      workspaceId,
      projectId: notification.projectId ?? undefined,
      actorId,
      data: { notification, unreadCount },
    })
  );
}

export function emitNotificationUpdated(
  workspaceId: string,
  recipientId: string,
  data: { notificationId?: string; allRead?: boolean; unreadCount: number }
): void {
  if (!ioInstance) return;
  ioInstance.to(userRoom(recipientId)).emit(
    'notification:updated',
    buildEnvelope({ workspaceId, data })
  );
}

export function emitDependencyUpdated(
  workspaceId: string,
  projectId: string,
  actorId: string,
  data: {
    taskId: string;
    dependsOnTaskId: string;
    action: 'ADDED' | 'REMOVED';
  }
): void {
  if (!ioInstance) return;
  ioInstance.to(projectRoom(projectId)).emit(
    'dependency:updated',
    buildEnvelope({ workspaceId, projectId, actorId, data })
  );
}

/**
 * Emits blocker events ONLY to authorized users' personal rooms
 * (workspace OWNER/ADMIN + project.memberIds) so both ProjectBoardPage and
 * the workspace-wide BlockersPage receive live updates without leaking private
 * project/blocker data to unassigned MEMBERs.
 */
export function emitBlockerEvent(
  eventName: 'blocker:created' | 'blocker:updated' | 'blocker:resolved',
  workspaceId: string,
  projectId: string,
  actorId: string,
  data: {
    blocker: BlockerDTO;
    taskId: string;
    openBlockerCount: number;
  },
  authorizedUserIds: string[]
): void {
  if (!ioInstance || authorizedUserIds.length === 0) return;
  const envelope = buildEnvelope({
    workspaceId,
    projectId,
    actorId,
    data,
  });
  const uniqueIds = Array.from(new Set(authorizedUserIds));
  for (const uid of uniqueIds) {
    ioInstance.to(userRoom(uid)).emit(eventName, envelope);
  }
}

export function emitStandupEvent(
  eventName: 'standup:submitted' | 'standup:updated',
  workspaceId: string,
  actorId: string,
  entry: StandupEntryDTO
): void {
  if (!ioInstance) return;
  ioInstance.to(workspaceRoom(workspaceId)).emit(
    eventName,
    buildEnvelope({ workspaceId, actorId, data: { entry } })
  );
}

/**
 * Emits decision events strictly to authorized users' personal rooms
 * (all workspace members for workspace-level decisions; OWNER/ADMIN + project.memberIds
 * for project-scoped decisions) so private-project decisions never leak.
 */
export function emitDecisionEvent(
  eventName: 'decision:created' | 'decision:updated',
  workspaceId: string,
  actorId: string,
  decision: DecisionDTO,
  authorizedUserIds: string[]
): void {
  if (!ioInstance || authorizedUserIds.length === 0) return;
  const envelope = buildEnvelope({
    workspaceId,
    projectId: decision.projectId ?? undefined,
    actorId,
    data: { decision },
  });
  const uniqueIds = Array.from(new Set(authorizedUserIds));
  for (const uid of uniqueIds) {
    ioInstance.to(userRoom(uid)).emit(eventName, envelope);
  }
}

export function emitRiskUpdated(
  workspaceId: string,
  actorId: string,
  projectId: string | undefined,
  data: { alertedCount: number },
  authorizedUserIds: string[]
): void {
  if (!ioInstance || authorizedUserIds.length === 0) return;
  const envelope = buildEnvelope({ workspaceId, projectId, actorId, data });
  const uniqueIds = Array.from(new Set(authorizedUserIds));
  for (const uid of uniqueIds) {
    ioInstance.to(userRoom(uid)).emit('risk:updated', envelope);
  }
}

/**
 * Immediately evicts all active sockets of a removed member from a workspace room
 * and any project rooms belonging to that workspace, updating presence accurately.
 */
export async function evictUserFromWorkspace(
  workspaceId: string,
  userId: string
): Promise<void> {
  if (!ioInstance) return;

  const sockets = await ioInstance.in(userRoom(userId)).fetchSockets();
  for (const socket of sockets) {
    const joinedProjects = socket.data.projectWorkspaces as Map<string, string> | undefined;
    if (joinedProjects) {
      for (const [projId, projWsId] of Array.from(joinedProjects.entries())) {
        if (projWsId === workspaceId) {
          socket.leave(projectRoom(projId));
          joinedProjects.delete(projId);
        }
      }
    }

    socket.leave(workspaceRoom(workspaceId));
    const result = removePresence(workspaceId, userId, socket.id);
    if (result.becameOffline) {
      emitPresenceUpdate(workspaceId, {
        userId,
        online: false,
        onlineUserIds: result.onlineUserIds,
      });
    }
  }
}

/**
 * Immediately evicts a user's sockets from a specific project room when removed from project.memberIds.
 */
export async function evictUserFromProject(
  workspaceId: string,
  projectId: string,
  userId: string
): Promise<void> {
  if (!ioInstance) return;

  const sockets = await ioInstance.in(userRoom(userId)).fetchSockets();
  for (const socket of sockets) {
    const joinedProjects = socket.data.projectWorkspaces as Map<string, string> | undefined;
    if (joinedProjects?.get(projectId) === workspaceId) {
      joinedProjects.delete(projectId);
    }
    socket.leave(projectRoom(projectId));
  }
}

/**
 * Disconnects all active sockets belonging to a deleted user immediately so they
 * cannot keep receiving room broadcasts after account deletion.
 */
export async function disconnectUserSockets(userId: string): Promise<void> {
  if (!ioInstance) return;
  ioInstance.in(userRoom(userId)).disconnectSockets(true);
}
