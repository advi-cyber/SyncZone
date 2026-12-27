import mongoose from 'mongoose';
import { StandupUpdate } from '../models/StandupUpdate';
import { Workspace } from '../models/Workspace';
import { WorkspaceMember, type WorkspaceRole } from '../models/WorkspaceMember';
import { emitStandupEvent } from '../socket/emitter';
import { AppError } from '../utils/AppError';
import { getLocalDateKey, isValidDateKey } from '../utils/timezone';
import { createNotifications } from './notificationService';

interface PopulatedUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  jobTitle?: string;
  avatarColor?: string;
}

export interface StandupUserDTO {
  id: string | null;
  name: string;
  jobTitle: string;
  avatarColor: string;
  role?: WorkspaceRole;
}

export interface StandupEntryDTO {
  id: string;
  workspaceId: string;
  standupDate: string;
  timezone: string;
  yesterday: string;
  today: string;
  blockers: string;
  author: StandupUserDTO;
  createdAt: Date;
  updatedAt: Date;
}

export interface StandupDashboardDTO {
  date: string;
  todayDate: string;
  timezone: string;
  summary: {
    totalMembers: number;
    submittedCount: number;
    missingCount: number;
    blockerCount: number;
  };
  entries: StandupEntryDTO[];
  missingMembers: StandupUserDTO[];
  mySubmission: StandupEntryDTO | null;
}

export interface StandupHistoryDayDTO {
  date: string;
  timezone: string;
  submittedCount: number;
  blockerCount: number;
  entries: StandupEntryDTO[];
}

const DELETED_USER: StandupUserDTO = {
  id: null,
  name: 'Deleted user',
  jobTitle: '',
  avatarColor: '#64748B',
};

function serializeStandup(
  row: {
    _id: mongoose.Types.ObjectId;
    workspaceId: mongoose.Types.ObjectId;
    standupDate: string;
    timezone: string;
    yesterday: string;
    today: string;
    blockers: string;
    userId: PopulatedUser | null;
    createdAt: Date;
    updatedAt: Date;
  },
  roleMap: Map<string, WorkspaceRole>
): StandupEntryDTO {
  const userObj =
    row.userId && typeof row.userId === 'object' && 'name' in row.userId ? row.userId : null;
  const uid = userObj ? userObj._id.toString() : null;

  return {
    id: row._id.toString(),
    workspaceId: row.workspaceId.toString(),
    standupDate: row.standupDate,
    timezone: row.timezone,
    yesterday: row.yesterday,
    today: row.today,
    blockers: row.blockers,
    author: userObj
      ? {
          id: uid,
          name: userObj.name,
          jobTitle: userObj.jobTitle ?? '',
          avatarColor: userObj.avatarColor ?? '#2563EB',
          role: uid ? roleMap.get(uid) : undefined,
        }
      : DELETED_USER,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function getWorkspaceTimezone(workspaceId: string): Promise<string> {
  const ws = await Workspace.findById(workspaceId).select('timezone').lean();
  if (!ws) {
    throw new AppError('Workspace not found.', 404, 'WORKSPACE_NOT_FOUND');
  }
  return ws.timezone || 'UTC';
}

export async function getStandupsForDate(
  workspaceId: string,
  actorId: string,
  requestedDate?: string,
  now: Date = new Date()
): Promise<StandupDashboardDTO> {
  const timezone = await getWorkspaceTimezone(workspaceId);
  const todayDate = getLocalDateKey(now, timezone);

  let date = todayDate;
  if (requestedDate) {
    if (!isValidDateKey(requestedDate)) {
      throw new AppError('Invalid standup date. Use YYYY-MM-DD.', 400, 'INVALID_DATE');
    }
    date = requestedDate;
  }

  const [memberships, rawEntries] = await Promise.all([
    WorkspaceMember.find({ workspaceId })
      .populate<{ userId: PopulatedUser | null }>('userId', 'name jobTitle avatarColor')
      .sort({ joinedAt: 1 })
      .lean(),
    StandupUpdate.find({ workspaceId, standupDate: date })
      .populate<{ userId: PopulatedUser | null }>('userId', 'name jobTitle avatarColor')
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  const roleMap = new Map<string, WorkspaceRole>();
  const activeMembers: StandupUserDTO[] = [];
  for (const m of memberships) {
    const u = m.userId && typeof m.userId === 'object' && 'name' in m.userId ? m.userId : null;
    if (!u) continue;
    const uid = u._id.toString();
    roleMap.set(uid, m.role);
    activeMembers.push({
      id: uid,
      name: u.name,
      jobTitle: u.jobTitle ?? '',
      avatarColor: u.avatarColor ?? '#2563EB',
      role: m.role,
    });
  }

  const entries = rawEntries.map((row) => serializeStandup(row, roleMap));
  const submittedUserIds = new Set(
    entries.map((e) => e.author.id).filter((id): id is string => Boolean(id))
  );

  const missingMembers = activeMembers.filter((m) => m.id && !submittedUserIds.has(m.id));
  const blockerCount = entries.filter((e) => e.blockers.trim().length > 0).length;
  const mySubmission = entries.find((e) => e.author.id === actorId) ?? null;

  return {
    date,
    todayDate,
    timezone,
    summary: {
      totalMembers: activeMembers.length,
      submittedCount: entries.length,
      missingCount: missingMembers.length,
      blockerCount,
    },
    entries,
    missingMembers,
    mySubmission,
  };
}

export async function getStandupHistory(
  workspaceId: string,
  options: { limit?: number; before?: string } = {}
): Promise<{ days: StandupHistoryDayDTO[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? 7, 1), 30);

  if (options.before && !isValidDateKey(options.before)) {
    throw new AppError('Invalid cursor date. Use YYYY-MM-DD.', 400, 'INVALID_DATE');
  }

  const match: Record<string, unknown> = {
    workspaceId: new mongoose.Types.ObjectId(workspaceId),
  };
  if (options.before) {
    match.standupDate = { $lt: options.before };
  }

  // Find distinct calendar dates in descending order (limit + 1 for pagination).
  const distinctDatesAgg = await StandupUpdate.aggregate<{ _id: string }>([
    { $match: match },
    { $group: { _id: '$standupDate' } },
    { $sort: { _id: -1 } },
    { $limit: limit + 1 },
  ]);

  const hasMore = distinctDatesAgg.length > limit;
  const pageDates = distinctDatesAgg.slice(0, limit).map((d) => d._id);
  const nextCursor =
    hasMore && pageDates.length > 0 ? pageDates[pageDates.length - 1] : null;

  if (pageDates.length === 0) {
    return { days: [], nextCursor: null };
  }

  const [memberships, rawEntries] = await Promise.all([
    WorkspaceMember.find({ workspaceId }).select('userId role').lean(),
    StandupUpdate.find({ workspaceId, standupDate: { $in: pageDates } })
      .populate<{ userId: PopulatedUser | null }>('userId', 'name jobTitle avatarColor')
      .sort({ standupDate: -1, createdAt: -1 })
      .lean(),
  ]);

  const roleMap = new Map(memberships.map((m) => [m.userId.toString(), m.role]));
  const grouped = new Map<string, StandupEntryDTO[]>();
  for (const d of pageDates) {
    grouped.set(d, []);
  }
  for (const row of rawEntries) {
    const entry = serializeStandup(row, roleMap);
    grouped.get(entry.standupDate)?.push(entry);
  }

  const days: StandupHistoryDayDTO[] = pageDates.map((date) => {
    const entries = grouped.get(date) ?? [];
    return {
      date,
      timezone: entries[0]?.timezone ?? 'UTC',
      submittedCount: entries.length,
      blockerCount: entries.filter((e) => e.blockers.trim().length > 0).length,
      entries,
    };
  });

  return { days, nextCursor };
}

export async function submitDailyStandup(
  workspaceId: string,
  actor: { id: string; name?: string; role: WorkspaceRole },
  input: { yesterday: string; today: string; blockers?: string },
  now: Date = new Date()
): Promise<StandupEntryDTO> {
  const timezone = await getWorkspaceTimezone(workspaceId);
  const standupDate = getLocalDateKey(now, timezone);

  let created;
  try {
    created = await StandupUpdate.create({
      workspaceId,
      userId: actor.id,
      standupDate,
      timezone,
      yesterday: input.yesterday,
      today: input.today,
      blockers: input.blockers ?? '',
    });
  } catch (err) {
    // Unique index (workspaceId, userId, standupDate) prevents duplicates even concurrently.
    if ((err as { code?: number } | null)?.code === 11000) {
      throw new AppError(
        'You have already submitted your standup for today. Edit your existing update instead.',
        409,
        'STANDUP_ALREADY_SUBMITTED'
      );
    }
    throw err;
  }

  const [populated, memberships] = await Promise.all([
    StandupUpdate.findById(created._id)
      .populate<{ userId: PopulatedUser | null }>('userId', 'name jobTitle avatarColor')
      .lean(),
    WorkspaceMember.find({ workspaceId }).select('userId role').lean(),
  ]);

  const roleMap = new Map(memberships.map((m) => [m.userId.toString(), m.role]));
  const entryDTO = serializeStandup(populated!, roleMap);

  const actorName = actor.name || 'Team member';
  const hasBlocker = Boolean(input.blockers && input.blockers.trim().length > 0);
  const otherMemberIds = memberships
    .map((m) => m.userId.toString())
    .filter((uid) => uid !== actor.id);

  if (otherMemberIds.length > 0) {
    await createNotifications(
      otherMemberIds.map((recipientId) => ({
        workspaceId,
        recipientId,
        actorId: actor.id,
        type: 'STANDUP_SUBMITTED',
        title: hasBlocker
          ? `${actorName} shared a standup with blockers`
          : `${actorName} posted today's standup`,
        message: hasBlocker
          ? `Blocker: ${input.blockers!.trim()}`.slice(0, 400)
          : `Today: ${input.today}`.slice(0, 400),
        dedupeKey: `standup:${created._id.toString()}:submitted:${recipientId}`,
      }))
    );
  }

  emitStandupEvent('standup:submitted', workspaceId, actor.id, entryDTO);
  return entryDTO;
}

export async function updateDailyStandup(
  workspaceId: string,
  standupId: string,
  actor: { id: string; name?: string; role: WorkspaceRole },
  input: { yesterday?: string; today?: string; blockers?: string },
  now: Date = new Date()
): Promise<StandupEntryDTO> {
  if (!mongoose.isValidObjectId(standupId)) {
    throw new AppError('Invalid standup ID.', 400, 'INVALID_STANDUP_ID');
  }

  const existing = await StandupUpdate.findOne({ _id: standupId, workspaceId }).lean();
  if (!existing) {
    throw new AppError('Standup update not found in this workspace.', 404, 'STANDUP_NOT_FOUND');
  }

  // Strict ownership: nobody (not even OWNER/ADMIN) can rewrite another member's standup.
  if (existing.userId.toString() !== actor.id) {
    throw new AppError(
      'You can only edit your own standup update.',
      403,
      'STANDUP_EDIT_FORBIDDEN'
    );
  }

  const timezone = await getWorkspaceTimezone(workspaceId);
  const todayDate = getLocalDateKey(now, timezone);
  if (existing.standupDate !== todayDate) {
    throw new AppError(
      "Only today's standup update can be edited.",
      409,
      'STANDUP_NOT_EDITABLE'
    );
  }

  const updates: Record<string, unknown> = {};
  if (input.yesterday !== undefined) updates.yesterday = input.yesterday;
  if (input.today !== undefined) updates.today = input.today;
  if (input.blockers !== undefined) updates.blockers = input.blockers;

  const updated = await StandupUpdate.findOneAndUpdate(
    { _id: standupId, workspaceId, userId: actor.id, standupDate: todayDate },
    { $set: updates },
    { new: true }
  )
    .populate<{ userId: PopulatedUser | null }>('userId', 'name jobTitle avatarColor')
    .lean();

  if (!updated) {
    throw new AppError(
      'Standup update could not be edited.',
      409,
      'STANDUP_NOT_EDITABLE'
    );
  }

  const memberships = await WorkspaceMember.find({ workspaceId }).select('userId role').lean();
  const roleMap = new Map(memberships.map((m) => [m.userId.toString(), m.role]));
  const entryDTO = serializeStandup(updated, roleMap);

  emitStandupEvent('standup:updated', workspaceId, actor.id, entryDTO);
  return entryDTO;
}
