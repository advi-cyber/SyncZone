import mongoose from 'mongoose';
import { Decision, type DecisionStatus } from '../models/Decision';
import { Project } from '../models/Project';
import { WorkspaceMember, type WorkspaceRole } from '../models/WorkspaceMember';
import { emitDecisionEvent } from '../socket/emitter';
import { AppError } from '../utils/AppError';
import { runSnapshotTransaction } from '../utils/dependencyLock';
import { createNotifications } from './notificationService';
import { getAuthorizedProject } from './workspaceService';

interface PopulatedUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  jobTitle?: string;
  avatarColor?: string;
}

interface PopulatedProject {
  _id: mongoose.Types.ObjectId;
  name: string;
}

export interface DecisionUserDTO {
  id: string | null;
  name: string;
  avatarColor: string;
}

export interface DecisionRevisionDTO {
  version: number;
  title: string;
  context: string;
  optionsConsidered: string;
  finalDecision: string;
  reasoning: string;
  status: DecisionStatus;
  projectId: string | null;
  projectName: string | null;
  editedBy: DecisionUserDTO;
  editedAt: Date;
}

export interface DecisionDTO {
  id: string;
  workspaceId: string;
  projectId: string | null;
  projectName: string | null;
  title: string;
  context: string;
  optionsConsidered: string;
  finalDecision: string;
  reasoning: string;
  status: DecisionStatus;
  version: number;
  createdBy: DecisionUserDTO;
  updatedBy: DecisionUserDTO;
  revisionCount: number;
  revisions?: DecisionRevisionDTO[];
  createdAt: Date;
  updatedAt: Date;
}

const DELETED_USER: DecisionUserDTO = {
  id: null,
  name: 'Deleted user',
  avatarColor: '#64748B',
};

function toUserDTO(ref: PopulatedUser | null | undefined): DecisionUserDTO {
  if (ref && typeof ref === 'object' && 'name' in ref) {
    return {
      id: ref._id.toString(),
      name: ref.name,
      avatarColor: ref.avatarColor ?? '#2563EB',
    };
  }
  return DELETED_USER;
}

async function getAuthorizedDecisionRecipients(
  workspaceId: string,
  projectMemberIds: mongoose.Types.ObjectId[] | null
): Promise<string[]> {
  if (!projectMemberIds) {
    const all = await WorkspaceMember.find({ workspaceId }).select('userId').lean();
    return all.map((m) => m.userId.toString());
  }
  const authorized = await WorkspaceMember.find({
    workspaceId,
    $or: [{ role: { $in: ['OWNER', 'ADMIN'] } }, { userId: { $in: projectMemberIds } }],
  })
    .select('userId')
    .lean();
  return authorized.map((m) => m.userId.toString());
}

interface RawDecisionPopulated {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  projectId: PopulatedProject | null;
  title: string;
  context: string;
  optionsConsidered: string;
  finalDecision: string;
  reasoning: string;
  status: DecisionStatus;
  version: number;
  createdBy: PopulatedUser | null;
  updatedBy: PopulatedUser | null;
  revisions: Array<{
    version: number;
    title: string;
    context: string;
    optionsConsidered: string;
    finalDecision: string;
    reasoning: string;
    status: DecisionStatus;
    projectId: PopulatedProject | null;
    editedBy: PopulatedUser | null;
    editedAt: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

function serializeDecision(row: RawDecisionPopulated, includeRevisions: boolean): DecisionDTO {
  const projObj =
    row.projectId && typeof row.projectId === 'object' && 'name' in row.projectId
      ? row.projectId
      : null;

  const dto: DecisionDTO = {
    id: row._id.toString(),
    workspaceId: row.workspaceId.toString(),
    projectId: projObj ? projObj._id.toString() : null,
    projectName: projObj ? projObj.name : null,
    title: row.title,
    context: row.context,
    optionsConsidered: row.optionsConsidered,
    finalDecision: row.finalDecision,
    reasoning: row.reasoning,
    status: row.status,
    version: row.version,
    createdBy: toUserDTO(row.createdBy),
    updatedBy: toUserDTO(row.updatedBy),
    revisionCount: row.revisions.length,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };

  if (includeRevisions) {
    dto.revisions = [...row.revisions]
      .sort((a, b) => b.version - a.version)
      .map((rev) => {
        const revProj =
          rev.projectId && typeof rev.projectId === 'object' && 'name' in rev.projectId
            ? rev.projectId
            : null;
        return {
          version: rev.version,
          title: rev.title,
          context: rev.context,
          optionsConsidered: rev.optionsConsidered,
          finalDecision: rev.finalDecision,
          reasoning: rev.reasoning,
          status: rev.status,
          projectId: revProj ? revProj._id.toString() : null,
          projectName: revProj ? revProj.name : null,
          editedBy: toUserDTO(rev.editedBy),
          editedAt: rev.editedAt,
        };
      });
  }

  return dto;
}

async function fetchPopulatedDecision(
  decisionId: string,
  includeRevisions: boolean
): Promise<DecisionDTO> {
  const query = Decision.findById(decisionId)
    .populate('projectId', 'name')
    .populate('createdBy', 'name avatarColor')
    .populate('updatedBy', 'name avatarColor');

  if (includeRevisions) {
    query
      .populate('revisions.editedBy', 'name avatarColor')
      .populate('revisions.projectId', 'name');
  }

  const row = (await query.lean()) as unknown as RawDecisionPopulated | null;
  if (!row) {
    throw new AppError('Decision not found.', 404, 'DECISION_NOT_FOUND');
  }
  return serializeDecision(row, includeRevisions);
}

export async function listDecisions(
  workspaceId: string,
  actor: { id: string; role: WorkspaceRole },
  filters: {
    search?: string;
    projectId?: string;
    status?: 'ACTIVE' | 'SUPERSEDED' | 'ALL';
  } = {}
): Promise<DecisionDTO[]> {
  const query: Record<string, unknown> = { workspaceId };

  if (filters.status && filters.status !== 'ALL') {
    query.status = filters.status;
  }

  if (filters.projectId === 'workspace') {
    query.projectId = null;
  } else if (filters.projectId) {
    const project = await getAuthorizedProject(workspaceId, filters.projectId, actor);
    query.projectId = project._id;
  } else if (actor.role === 'MEMBER') {
    const assignedProjects = await Project.find({ workspaceId, memberIds: actor.id })
      .select('_id')
      .lean();
    query.$or = [
      { projectId: null },
      { projectId: { $in: assignedProjects.map((p) => p._id) } },
    ];
  }

  if (filters.search && filters.search.trim()) {
    const escaped = filters.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const searchCond = [
      { title: { $regex: escaped, $options: 'i' } },
      { context: { $regex: escaped, $options: 'i' } },
      { finalDecision: { $regex: escaped, $options: 'i' } },
      { reasoning: { $regex: escaped, $options: 'i' } },
    ];
    if (query.$or) {
      query.$and = [{ $or: query.$or }, { $or: searchCond }];
      delete query.$or;
    } else {
      query.$or = searchCond;
    }
  }

  const rows = (await Decision.find(query)
    .populate('projectId', 'name')
    .populate('createdBy', 'name avatarColor')
    .populate('updatedBy', 'name avatarColor')
    .sort({ updatedAt: -1 })
    .lean()) as unknown as RawDecisionPopulated[];

  return rows.map((r) => serializeDecision(r, false));
}

export async function getDecisionById(
  workspaceId: string,
  decisionId: string,
  actor: { id: string; role: WorkspaceRole }
): Promise<DecisionDTO> {
  if (!mongoose.isValidObjectId(decisionId)) {
    throw new AppError('Invalid decision ID.', 400, 'INVALID_DECISION_ID');
  }

  const raw = await Decision.findOne({ _id: decisionId, workspaceId })
    .select('projectId')
    .lean();
  if (!raw) {
    throw new AppError('Decision not found in this workspace.', 404, 'DECISION_NOT_FOUND');
  }

  if (raw.projectId) {
    await getAuthorizedProject(workspaceId, raw.projectId.toString(), actor);
  }

  return fetchPopulatedDecision(decisionId, true);
}

export async function createDecision(
  workspaceId: string,
  actor: { id: string; name?: string; role: WorkspaceRole },
  input: {
    title: string;
    context: string;
    optionsConsidered?: string;
    finalDecision: string;
    reasoning?: string;
    projectId?: string | null;
    status?: DecisionStatus;
  }
): Promise<DecisionDTO> {
  let projectMemberIds: mongoose.Types.ObjectId[] | null = null;
  let projectName: string | null = null;

  if (input.projectId) {
    const project = await getAuthorizedProject(workspaceId, input.projectId, actor);
    if (project.status === 'ARCHIVED') {
      throw new AppError(
        'Cannot create decisions for an archived project. Restore the project first.',
        400,
        'PROJECT_ARCHIVED'
      );
    }
    projectMemberIds = project.memberIds;
    projectName = project.name;
  }

  const created = await Decision.create({
    workspaceId,
    projectId: input.projectId ?? null,
    title: input.title,
    context: input.context,
    optionsConsidered: input.optionsConsidered ?? '',
    finalDecision: input.finalDecision,
    reasoning: input.reasoning ?? '',
    status: input.status ?? 'ACTIVE',
    version: 1,
    createdBy: actor.id,
    updatedBy: actor.id,
    revisions: [],
  });

  const [dto, recipientIds] = await Promise.all([
    fetchPopulatedDecision(created._id.toString(), true),
    getAuthorizedDecisionRecipients(workspaceId, projectMemberIds),
  ]);

  const actorName = actor.name || 'Team member';
  const scopeLabel = projectName ? `in ${projectName}` : 'for the workspace';
  const notifyIds = recipientIds.filter((uid) => uid !== actor.id);

  if (notifyIds.length > 0) {
    await createNotifications(
      notifyIds.map((recipientId) => ({
        workspaceId,
        recipientId,
        actorId: actor.id,
        type: 'DECISION_RECORDED',
        title: `Decision recorded: "${created.title}"`,
        message: `${actorName} recorded a decision ${scopeLabel}.`.slice(0, 400),
        projectId: input.projectId ?? null,
        dedupeKey: `decision:${created._id.toString()}:recorded:${recipientId}`,
      }))
    );
  }

  emitDecisionEvent('decision:created', workspaceId, actor.id, dto, recipientIds);
  return dto;
}

export async function updateDecision(
  workspaceId: string,
  decisionId: string,
  actor: { id: string; name?: string; role: WorkspaceRole },
  input: {
    expectedVersion: number;
    title?: string;
    context?: string;
    optionsConsidered?: string;
    finalDecision?: string;
    reasoning?: string;
    projectId?: string | null;
    status?: DecisionStatus;
  }
): Promise<DecisionDTO> {
  if (!mongoose.isValidObjectId(decisionId)) {
    throw new AppError('Invalid decision ID.', 400, 'INVALID_DECISION_ID');
  }

  const { nextProjectMemberIds } = await runSnapshotTransaction(
    async (session) => {
      const existing = await Decision.findOne({ _id: decisionId, workspaceId })
        .session(session)
        .lean();
      if (!existing) {
        throw new AppError('Decision not found in this workspace.', 404, 'DECISION_NOT_FOUND');
      }

      // Authorize access to existing project if scoped and block edits when archived
      let oldMemberIds: mongoose.Types.ObjectId[] | null = null;
      if (existing.projectId) {
        const oldProj = await Project.findOne({ _id: existing.projectId, workspaceId })
          .select('memberIds status')
          .session(session)
          .lean();
        if (oldProj) {
          if (
            actor.role === 'MEMBER' &&
            !oldProj.memberIds.some((id) => id.toString() === actor.id)
          ) {
            throw new AppError('You do not have access to this project.', 403, 'PROJECT_FORBIDDEN');
          }
          if (oldProj.status === 'ARCHIVED') {
            throw new AppError(
              'Cannot edit decisions inside an archived project. Restore the project first.',
              400,
              'PROJECT_ARCHIVED'
            );
          }
          oldMemberIds = oldProj.memberIds;
        }
      }

      // Strict edit permission: OWNER/ADMIN can edit any; MEMBER only their own
      if (actor.role === 'MEMBER' && existing.createdBy.toString() !== actor.id) {
        throw new AppError(
          'Members can only edit decisions they created.',
          403,
          'DECISION_EDIT_FORBIDDEN'
        );
      }

      // Authorize target project if changing projectId
      let newMemberIds: mongoose.Types.ObjectId[] | null = oldMemberIds;
      const nextProjectId =
        input.projectId !== undefined ? input.projectId : existing.projectId?.toString() ?? null;

      if (input.projectId !== undefined) {
        if (input.projectId === null) {
          newMemberIds = null;
        } else {
          const targetProj = await Project.findOne({ _id: input.projectId, workspaceId })
            .select('memberIds status')
            .session(session)
            .lean();
          if (!targetProj) {
            throw new AppError('Project not found in this workspace.', 404, 'PROJECT_NOT_FOUND');
          }
          if (
            actor.role === 'MEMBER' &&
            !targetProj.memberIds.some((id) => id.toString() === actor.id)
          ) {
            throw new AppError('You do not have access to this project.', 403, 'PROJECT_FORBIDDEN');
          }
          if (targetProj.status === 'ARCHIVED') {
            throw new AppError(
              'Cannot link a decision to an archived project.',
              400,
              'PROJECT_ARCHIVED'
            );
          }
          newMemberIds = targetProj.memberIds;
        }
      }

      if (existing.version !== input.expectedVersion) {
        throw new AppError(
          'This decision was updated by someone else. Refresh and try again.',
          409,
          'DECISION_VERSION_CONFLICT'
        );
      }

      // Preserve the exact previous state in revisions[] before overwriting fields.
      const revisionSnapshot = {
        version: existing.version,
        title: existing.title,
        context: existing.context,
        optionsConsidered: existing.optionsConsidered,
        finalDecision: existing.finalDecision,
        reasoning: existing.reasoning,
        status: existing.status,
        projectId: existing.projectId,
        editedBy: existing.updatedBy,
        editedAt: existing.updatedAt,
      };

      const setFields: Record<string, unknown> = {
        updatedBy: actor.id,
        projectId: nextProjectId,
      };
      if (input.title !== undefined) setFields.title = input.title;
      if (input.context !== undefined) setFields.context = input.context;
      if (input.optionsConsidered !== undefined) {
        setFields.optionsConsidered = input.optionsConsidered;
      }
      if (input.finalDecision !== undefined) setFields.finalDecision = input.finalDecision;
      if (input.reasoning !== undefined) setFields.reasoning = input.reasoning;
      if (input.status !== undefined) setFields.status = input.status;

      const updated = await Decision.findOneAndUpdate(
        { _id: decisionId, workspaceId, version: input.expectedVersion },
        {
          $push: { revisions: revisionSnapshot },
          $set: setFields,
          $inc: { version: 1 },
        },
        { new: true, session }
      ).lean();

      if (!updated) {
        throw new AppError(
          'This decision was updated by someone else. Refresh and try again.',
          409,
          'DECISION_VERSION_CONFLICT'
        );
      }

      return { nextProjectMemberIds: newMemberIds };
    },
    {
      busyMessage: 'Another update is in progress for this decision. Please retry in a moment.',
      busyCode: 'DECISION_LOCK_BUSY',
    }
  );

  const [dto, newRecipients] = await Promise.all([
    fetchPopulatedDecision(decisionId, true),
    getAuthorizedDecisionRecipients(workspaceId, nextProjectMemberIds),
  ]);

  // Emit only to currently authorized viewers of the updated decision.
  // (Old viewers who lost visibility are not sent the new private payload.)
  emitDecisionEvent('decision:updated', workspaceId, actor.id, dto, newRecipients);

  return dto;
}
