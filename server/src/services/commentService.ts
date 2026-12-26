import mongoose from 'mongoose';
import { Task } from '../models/Task';
import { TaskComment } from '../models/TaskComment';
import { User } from '../models/User';
import { WorkspaceMember, type WorkspaceRole } from '../models/WorkspaceMember';
import { emitCommentCreated, emitCommentDeleted } from '../socket/emitter';
import { AppError } from '../utils/AppError';
import { recordActivity } from './activityService';
import {
  createNotifications,
  filterAuthorizedProjectRecipients,
  type CreateNotificationInput,
} from './notificationService';
import { getAuthorizedProject } from './workspaceService';

interface PopulatedUserRef {
  _id: mongoose.Types.ObjectId;
  name: string;
  avatarColor?: string;
}

export interface TaskCommentDTO {
  id: string;
  workspaceId: string;
  projectId: string;
  taskId: string;
  content: string;
  author: {
    id: string | null;
    name: string;
    avatarColor: string;
  };
  mentions: Array<{
    id: string;
    name: string;
    avatarColor: string;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

const DELETED_USER = {
  id: null,
  name: 'Deleted user',
  avatarColor: '#64748B',
};

const MENTION_EMAIL_REGEX = /@([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;

function extractMentionEmails(content: string): string[] {
  const found = new Set<string>();
  let match: RegExpExecArray | null;
  const regex = new RegExp(MENTION_EMAIL_REGEX.source, 'g');
  while ((match = regex.exec(content)) !== null) {
    found.add(match[1].toLowerCase());
  }
  return Array.from(found);
}

interface SerializableComment {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  taskId: mongoose.Types.ObjectId;
  content: string;
  authorId: PopulatedUserRef | null;
  mentionedUserIds: Array<PopulatedUserRef | null>;
  createdAt: Date;
  updatedAt: Date;
}

function serializeComment(row: SerializableComment): TaskCommentDTO {
  const authorObj =
    row.authorId && typeof row.authorId === 'object' && 'name' in row.authorId
      ? row.authorId
      : null;

  const mentions = (row.mentionedUserIds ?? [])
    .filter((u): u is PopulatedUserRef => Boolean(u && typeof u === 'object' && 'name' in u))
    .map((u) => ({
      id: u._id.toString(),
      name: u.name,
      avatarColor: u.avatarColor ?? '#2563EB',
    }));

  return {
    id: row._id.toString(),
    workspaceId: row.workspaceId.toString(),
    projectId: row.projectId.toString(),
    taskId: row.taskId.toString(),
    content: row.content,
    author: authorObj
      ? {
          id: authorObj._id.toString(),
          name: authorObj.name,
          avatarColor: authorObj.avatarColor ?? '#2563EB',
        }
      : DELETED_USER,
    mentions,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function resolveMentionedUserIds(
  workspaceId: string,
  projectMemberIds: mongoose.Types.ObjectId[],
  explicitIds: string[],
  content: string
): Promise<mongoose.Types.ObjectId[]> {
  const projectMemberSet = new Set(projectMemberIds.map((id) => id.toString()));
  const validatedIds = new Set<string>();

  // Explicit mentionedUserIds MUST belong to the workspace and have access to this project.
  const uniqueExplicit = Array.from(new Set(explicitIds));
  if (uniqueExplicit.length > 0) {
    for (const id of uniqueExplicit) {
      if (!mongoose.isValidObjectId(id)) {
        throw new AppError('Invalid mentioned user ID.', 400, 'INVALID_MENTION_USER');
      }
    }

    const memberships = await WorkspaceMember.find({
      workspaceId,
      userId: { $in: uniqueExplicit },
    })
      .select('userId role')
      .lean();

    if (memberships.length !== uniqueExplicit.length) {
      throw new AppError(
        'Mentioned users must belong to this workspace.',
        400,
        'MENTION_NOT_IN_WORKSPACE'
      );
    }

    for (const membership of memberships) {
      const uid = membership.userId.toString();
      const canAccessProject =
        membership.role === 'OWNER' ||
        membership.role === 'ADMIN' ||
        projectMemberSet.has(uid);
      if (!canAccessProject) {
        throw new AppError(
          'Mentioned users must have access to this project.',
          403,
          'MENTION_FORBIDDEN'
        );
      }
      validatedIds.add(uid);
    }
  }

  // Inline @email mentions are matched ONLY against authorized project members (never leaking external accounts).
  const mentionEmails = extractMentionEmails(content);
  if (mentionEmails.length > 0) {
    const users = await User.find({ email: { $in: mentionEmails } })
      .select('_id')
      .lean();
    if (users.length > 0) {
      const candidateIds = users.map((u) => u._id);
      const memberships = await WorkspaceMember.find({
        workspaceId,
        userId: { $in: candidateIds },
      })
        .select('userId role')
        .lean();

      for (const m of memberships) {
        const uid = m.userId.toString();
        if (m.role === 'OWNER' || m.role === 'ADMIN' || projectMemberSet.has(uid)) {
          validatedIds.add(uid);
        }
      }
    }
  }

  return Array.from(validatedIds).map((id) => new mongoose.Types.ObjectId(id));
}

export async function listTaskComments(
  workspaceId: string,
  projectId: string,
  taskId: string,
  actor: { id: string; role: WorkspaceRole }
): Promise<TaskCommentDTO[]> {
  await getAuthorizedProject(workspaceId, projectId, actor);

  if (!mongoose.isValidObjectId(taskId)) {
    throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
  }

  const taskExists = await Task.exists({ _id: taskId, workspaceId, projectId });
  if (!taskExists) {
    throw new AppError('Task not found in this project.', 404, 'TASK_NOT_FOUND');
  }

  const rows = await TaskComment.find({ workspaceId, projectId, taskId })
    .populate<{ authorId: PopulatedUserRef | null }>('authorId', 'name avatarColor')
    .populate<{ mentionedUserIds: Array<PopulatedUserRef | null> }>(
      'mentionedUserIds',
      'name avatarColor'
    )
    .sort({ createdAt: 1, _id: 1 })
    .lean();

  return rows.map((row) => serializeComment(row));
}

export async function createTaskComment(
  workspaceId: string,
  projectId: string,
  taskId: string,
  actor: { id: string; name: string; role: WorkspaceRole },
  input: { content: string; mentionedUserIds?: string[] }
): Promise<TaskCommentDTO> {
  const project = await getAuthorizedProject(workspaceId, projectId, actor);

  if (project.status === 'ARCHIVED') {
    throw new AppError(
      'Cannot add comments inside an archived project. Restore the project first.',
      400,
      'PROJECT_ARCHIVED'
    );
  }

  if (!mongoose.isValidObjectId(taskId)) {
    throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
  }

  const task = await Task.findOne({ _id: taskId, workspaceId, projectId }).lean();
  if (!task) {
    throw new AppError('Task not found in this project.', 404, 'TASK_NOT_FOUND');
  }

  const mentionedObjectIds = await resolveMentionedUserIds(
    workspaceId,
    project.memberIds,
    input.mentionedUserIds ?? [],
    input.content
  );

  const created = await TaskComment.create({
    workspaceId,
    projectId,
    taskId,
    authorId: actor.id,
    content: input.content.trim(),
    mentionedUserIds: mentionedObjectIds,
  });

  // Side effects strictly after successful DB write.
  await recordActivity({
    workspaceId,
    projectId,
    taskId,
    actorId: actor.id,
    action: 'COMMENT_ADDED',
    entityType: 'COMMENT',
    entityId: created._id.toString(),
    summary: `${actor.name} commented on "${task.title}"`,
    metadata: { taskTitle: task.title },
  });

  const mentionRecipientIds = mentionedObjectIds.map((id) => id.toString());
  const taskStakeholderIds = [
    task.assigneeId ? task.assigneeId.toString() : '',
    task.createdBy.toString(),
  ].filter(Boolean);

  const authorizedStakeholders = await filterAuthorizedProjectRecipients(
    workspaceId,
    project.memberIds,
    [...mentionRecipientIds, ...taskStakeholderIds],
    actor.id
  );
  const authorizedSet = new Set(authorizedStakeholders);

  const snippet = created.content.slice(0, 120);
  const notifInputs: CreateNotificationInput[] = [];

  for (const uid of mentionRecipientIds) {
    if (!authorizedSet.has(uid)) continue;
    notifInputs.push({
      workspaceId,
      recipientId: uid,
      actorId: actor.id,
      type: 'MENTION',
      title: `You were mentioned on "${task.title}"`,
      message: `${actor.name}: ${snippet}`,
      projectId,
      taskId,
      dedupeKey: `comment:${created._id.toString()}:recipient:${uid}`,
    });
  }

  for (const uid of taskStakeholderIds) {
    if (!authorizedSet.has(uid)) continue;
    notifInputs.push({
      workspaceId,
      recipientId: uid,
      actorId: actor.id,
      type: 'COMMENT_ADDED',
      title: `New comment on "${task.title}"`,
      message: `${actor.name}: ${snippet}`,
      projectId,
      taskId,
      dedupeKey: `comment:${created._id.toString()}:recipient:${uid}`,
    });
  }

  await createNotifications(notifInputs);

  const populated = await TaskComment.findById(created._id)
    .populate<{ authorId: PopulatedUserRef | null }>('authorId', 'name avatarColor')
    .populate<{ mentionedUserIds: Array<PopulatedUserRef | null> }>(
      'mentionedUserIds',
      'name avatarColor'
    )
    .lean();

  const commentDTO = serializeComment(populated!);
  emitCommentCreated(workspaceId, projectId, actor.id, taskId, commentDTO);
  return commentDTO;
}

export async function deleteTaskComment(
  workspaceId: string,
  projectId: string,
  taskId: string,
  commentId: string,
  actor: { id: string; name: string; role: WorkspaceRole }
): Promise<void> {
  const project = await getAuthorizedProject(workspaceId, projectId, actor);

  if (project.status === 'ARCHIVED') {
    throw new AppError(
      'Cannot delete comments inside an archived project.',
      400,
      'PROJECT_ARCHIVED'
    );
  }

  if (!mongoose.isValidObjectId(taskId)) {
    throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
  }
  if (!mongoose.isValidObjectId(commentId)) {
    throw new AppError('Invalid comment ID.', 400, 'INVALID_COMMENT_ID');
  }

  const comment = await TaskComment.findOne({ _id: commentId, workspaceId, projectId, taskId });
  if (!comment) {
    throw new AppError('Comment not found on this task.', 404, 'COMMENT_NOT_FOUND');
  }

  const isAuthor = comment.authorId.toString() === actor.id;
  if (actor.role === 'MEMBER' && !isAuthor) {
    throw new AppError(
      'Members can only delete their own comments.',
      403,
      'COMMENT_DELETE_FORBIDDEN'
    );
  }

  await TaskComment.deleteOne({ _id: comment._id });

  await recordActivity({
    workspaceId,
    projectId,
    taskId,
    actorId: actor.id,
    action: 'COMMENT_DELETED',
    entityType: 'COMMENT',
    entityId: comment._id.toString(),
    summary: `${actor.name} deleted a comment`,
    metadata: { taskId },
  });

  emitCommentDeleted(workspaceId, projectId, actor.id, taskId, comment._id.toString());
}
