import mongoose from 'mongoose';
import { getAllowedOrigins, getEnv } from '../config/env';
import { PLANS, type PlanTier } from '../config/plans';
import { Invitation, type InvitationRole, type InvitationStatus } from '../models/Invitation';
import { Project } from '../models/Project';
import { Subscription } from '../models/Subscription';
import { Task } from '../models/Task';
import { User } from '../models/User';
import { Workspace } from '../models/Workspace';
import { WorkspaceMember, type WorkspaceRole } from '../models/WorkspaceMember';
import { evictUserFromWorkspace } from '../socket/emitter';
import { AppError } from '../utils/AppError';
import { withWorkspaceQuotaLock } from '../utils/quotaLock';
import { generateSecureToken, hashToken } from '../utils/tokens';
import { sendWorkspaceInvitationEmail } from './emailService';
import { resolveEffectiveSubscription } from './entitlementService';

const INVITATION_TTL_DAYS = 7;
const INVITATION_TTL_MS = INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000;

interface PopulatedUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  jobTitle?: string;
  avatarColor?: string;
}

export interface WorkspaceMemberDTO {
  id: string;
  userId: string;
  name: string;
  email: string;
  jobTitle: string;
  avatarColor: string;
  role: WorkspaceRole;
  joinedAt: Date;
}

export interface InvitationDTO {
  id: string;
  workspaceId: string;
  email: string;
  role: InvitationRole;
  status: InvitationStatus;
  invitedByName: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

function resolveInvitationStatus(inv: { status: InvitationStatus; expiresAt: Date }): InvitationStatus {
  if (inv.status === 'PENDING' && inv.expiresAt.getTime() <= Date.now()) {
    return 'EXPIRED';
  }
  return inv.status;
}

export async function listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberDTO[]> {
  const memberships = await WorkspaceMember.find({ workspaceId })
    .populate<{ userId: PopulatedUser }>('userId', 'name email jobTitle avatarColor')
    .sort({ joinedAt: 1 })
    .lean();

  return memberships
    .filter((m) => m.userId && typeof m.userId === 'object')
    .map((m) => ({
      id: m._id.toString(),
      userId: m.userId._id.toString(),
      name: m.userId.name,
      email: m.userId.email,
      jobTitle: m.userId.jobTitle ?? '',
      avatarColor: m.userId.avatarColor ?? '#2563EB',
      role: m.role,
      joinedAt: m.joinedAt,
    }));
}

export async function updateWorkspaceMemberRole(
  workspaceId: string,
  targetMemberId: string,
  newRole: InvitationRole,
  actorRole: WorkspaceRole
): Promise<WorkspaceMemberDTO> {
  if (actorRole !== 'OWNER') {
    throw new AppError(
      'Only the workspace owner can change member roles.',
      403,
      'INSUFFICIENT_ROLE'
    );
  }

  if (!mongoose.isValidObjectId(targetMemberId)) {
    throw new AppError('Invalid member ID.', 400, 'INVALID_MEMBER_ID');
  }

  const membership = await WorkspaceMember.findOne({
    _id: targetMemberId,
    workspaceId,
  }).populate<{ userId: PopulatedUser }>('userId', 'name email jobTitle avatarColor');

  if (!membership) {
    throw new AppError('Member not found in this workspace.', 404, 'MEMBER_NOT_FOUND');
  }

  if (membership.role === 'OWNER') {
    throw new AppError(
      'The workspace owner role cannot be modified.',
      403,
      'CANNOT_MODIFY_OWNER'
    );
  }

  membership.role = newRole;
  await membership.save();

  return {
    id: membership._id.toString(),
    userId: membership.userId._id.toString(),
    name: membership.userId.name,
    email: membership.userId.email,
    jobTitle: membership.userId.jobTitle ?? '',
    avatarColor: membership.userId.avatarColor ?? '#2563EB',
    role: membership.role,
    joinedAt: membership.joinedAt,
  };
}

export async function removeWorkspaceMember(
  workspaceId: string,
  targetMemberId: string,
  actorRole: WorkspaceRole
): Promise<void> {
  if (actorRole !== 'OWNER' && actorRole !== 'ADMIN') {
    throw new AppError('You do not have permission to remove members.', 403, 'INSUFFICIENT_ROLE');
  }

  if (!mongoose.isValidObjectId(targetMemberId)) {
    throw new AppError('Invalid member ID.', 400, 'INVALID_MEMBER_ID');
  }

  const membership = await WorkspaceMember.findOne({ _id: targetMemberId, workspaceId });
  if (!membership) {
    throw new AppError('Member not found in this workspace.', 404, 'MEMBER_NOT_FOUND');
  }

  if (membership.role === 'OWNER') {
    throw new AppError('The workspace owner cannot be removed.', 403, 'CANNOT_REMOVE_OWNER');
  }

  if (actorRole === 'ADMIN' && membership.role === 'ADMIN') {
    throw new AppError(
      'Admins cannot remove other admins. Only the workspace owner can.',
      403,
      'INSUFFICIENT_ROLE'
    );
  }

  const targetUserId = membership.userId;
  await WorkspaceMember.deleteOne({ _id: membership._id });

  // Clean up project access and unassign tasks inside this workspace only.
  await Promise.all([
    Project.updateMany({ workspaceId }, { $pull: { memberIds: targetUserId } }),
    Task.updateMany({ workspaceId, assigneeId: targetUserId }, { $set: { assigneeId: null } }),
    User.updateOne(
      { _id: targetUserId, activeWorkspaceId: workspaceId },
      { $set: { activeWorkspaceId: null } }
    ),
  ]);

  // Immediately revoke active socket room access and update presence.
  await evictUserFromWorkspace(workspaceId, targetUserId.toString());
}

export async function listWorkspaceInvitations(workspaceId: string): Promise<InvitationDTO[]> {
  const invitations = await Invitation.find({ workspaceId })
    .populate<{ invitedBy: PopulatedUser }>('invitedBy', 'name email')
    .sort({ createdAt: -1 })
    .lean();

  return invitations.map((inv) => ({
    id: inv._id.toString(),
    workspaceId: inv.workspaceId.toString(),
    email: inv.email,
    role: inv.role,
    status: resolveInvitationStatus(inv),
    invitedByName:
      inv.invitedBy && typeof inv.invitedBy === 'object' ? inv.invitedBy.name : 'Team member',
    expiresAt: inv.expiresAt,
    acceptedAt: inv.acceptedAt,
    revokedAt: inv.revokedAt,
    createdAt: inv.createdAt,
  }));
}

export async function createWorkspaceInvitation(
  workspaceId: string,
  actor: { id: string; name: string; role: WorkspaceRole },
  input: { email: string; role: InvitationRole }
): Promise<{ invitation: InvitationDTO; devInviteUrl?: string }> {
  if (actor.role !== 'OWNER' && actor.role !== 'ADMIN') {
    throw new AppError('You do not have permission to invite members.', 403, 'INSUFFICIENT_ROLE');
  }

  // Prevent privilege escalation: only OWNER can invite ADMINs.
  if (actor.role === 'ADMIN' && input.role === 'ADMIN') {
    throw new AppError(
      'Only the workspace owner can invite users as Admins.',
      403,
      'INSUFFICIENT_ROLE'
    );
  }

  const normalizedEmail = input.email.trim().toLowerCase();

  const workspace = await Workspace.findById(workspaceId).lean();
  if (!workspace) {
    throw new AppError('Workspace not found.', 404, 'WORKSPACE_NOT_FOUND');
  }

  // Serialize member + pending invite quota checks atomically.
  const { invitation, rawToken } = await withWorkspaceQuotaLock(workspaceId, async () => {
    // Reject inviting someone who already belongs to this workspace.
    const existingUser = await User.findOne({ email: normalizedEmail }).lean();
    if (existingUser) {
      const existingMembership = await WorkspaceMember.findOne({
        workspaceId,
        userId: existingUser._id,
      }).lean();
      if (existingMembership) {
        throw new AppError(
          'This user is already a member of this workspace.',
          409,
          'ALREADY_MEMBER'
        );
      }
    }

    // Mark stale expired PENDING invitations as EXPIRED before checking duplicates and quotas.
    const now = new Date();
    await Invitation.updateMany(
      { workspaceId, status: 'PENDING', expiresAt: { $lte: now } },
      { $set: { status: 'EXPIRED' } }
    );

    const duplicatePending = await Invitation.findOne({
      workspaceId,
      email: normalizedEmail,
      status: 'PENDING',
    }).lean();
    if (duplicatePending) {
      throw new AppError(
        'A pending invitation already exists for this email address.',
        409,
        'DUPLICATE_INVITATION'
      );
    }

    const [subscription, currentMemberCount, pendingInviteCount] = await Promise.all([
      Subscription.findOne({ workspaceId }).lean(),
      WorkspaceMember.countDocuments({ workspaceId }),
      Invitation.countDocuments({
        workspaceId,
        status: 'PENDING',
        expiresAt: { $gt: now },
      }),
    ]);

    const effective = resolveEffectiveSubscription(subscription, now);
    const plan: PlanTier = effective.effectivePlan;
    const maxMembers = effective.limits.maxMembersPerWorkspace;

    if (currentMemberCount + pendingInviteCount >= maxMembers) {
      throw new AppError(
        `Your ${PLANS[plan].name} plan allows up to ${maxMembers} members (including pending invitations).`,
        403,
        'PLAN_LIMIT_REACHED'
      );
    }

    const token = generateSecureToken();
    const tokenHash = hashToken(token);
    const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);

    const created = await Invitation.create({
      workspaceId,
      email: normalizedEmail,
      role: input.role,
      tokenHash,
      status: 'PENDING',
      invitedBy: actor.id,
      expiresAt,
    });

    return { invitation: created, rawToken: token };
  });

  const clientBase = getAllowedOrigins()[0] ?? 'http://localhost:5173';
  const inviteUrl = `${clientBase.replace(/\/$/, '')}/invitations/accept?token=${rawToken}`;

  await sendWorkspaceInvitationEmail({
    to: normalizedEmail,
    workspaceName: workspace.name,
    inviterName: actor.name,
    role: input.role,
    inviteUrl,
    expiresInDays: INVITATION_TTL_DAYS,
  });

  const env = getEnv();
  return {
    invitation: {
      id: invitation._id.toString(),
      workspaceId: invitation.workspaceId.toString(),
      email: invitation.email,
      role: invitation.role,
      status: invitation.status,
      invitedByName: actor.name,
      expiresAt: invitation.expiresAt,
      acceptedAt: invitation.acceptedAt,
      revokedAt: invitation.revokedAt,
      createdAt: invitation.createdAt,
    },
    // Strictly development-only so local testing works without real SMTP; never exposed in production.
    ...(env.NODE_ENV === 'development' ? { devInviteUrl: inviteUrl } : {}),
  };
}

export async function revokeWorkspaceInvitation(
  workspaceId: string,
  invitationId: string,
  actorRole: WorkspaceRole
): Promise<void> {
  if (actorRole !== 'OWNER' && actorRole !== 'ADMIN') {
    throw new AppError(
      'You do not have permission to revoke invitations.',
      403,
      'INSUFFICIENT_ROLE'
    );
  }

  if (!mongoose.isValidObjectId(invitationId)) {
    throw new AppError('Invalid invitation ID.', 400, 'INVALID_INVITATION_ID');
  }

  const invitation = await Invitation.findOne({ _id: invitationId, workspaceId });
  if (!invitation) {
    throw new AppError('Invitation not found.', 404, 'INVITATION_NOT_FOUND');
  }

  if (actorRole === 'ADMIN' && invitation.role === 'ADMIN') {
    throw new AppError(
      'Only the workspace owner can revoke Admin invitations.',
      403,
      'INSUFFICIENT_ROLE'
    );
  }

  if (invitation.status !== 'PENDING') {
    throw new AppError(
      'Only pending invitations can be revoked.',
      400,
      'INVITATION_NOT_PENDING'
    );
  }

  invitation.status = 'REVOKED';
  invitation.revokedAt = new Date();
  await invitation.save();
}

export async function previewInvitation(rawToken: string) {
  if (!rawToken || rawToken.length < 32) {
    throw new AppError('This invitation link is invalid.', 400, 'INVALID_INVITATION_TOKEN');
  }

  const tokenHash = hashToken(rawToken);
  const invitation = await Invitation.findOne({ tokenHash })
    .populate<{ workspaceId: { _id: mongoose.Types.ObjectId; name: string } }>(
      'workspaceId',
      'name'
    )
    .populate<{ invitedBy: PopulatedUser }>('invitedBy', 'name')
    .lean();

  if (!invitation) {
    throw new AppError('This invitation link is invalid.', 404, 'INVITATION_NOT_FOUND');
  }

  const effectiveStatus = resolveInvitationStatus(invitation);
  return {
    workspaceName:
      invitation.workspaceId && typeof invitation.workspaceId === 'object'
        ? invitation.workspaceId.name
        : 'Workspace',
    inviterName:
      invitation.invitedBy && typeof invitation.invitedBy === 'object'
        ? invitation.invitedBy.name
        : 'Team member',
    email: invitation.email,
    role: invitation.role,
    status: effectiveStatus,
    expiresAt: invitation.expiresAt,
  };
}

export async function acceptWorkspaceInvitation(
  rawToken: string,
  user: { id: string; email: string }
) {
  const tokenHash = hashToken(rawToken);
  const lookup = await Invitation.findOne({ tokenHash }).lean();

  if (!lookup) {
    throw new AppError('This invitation link is invalid.', 404, 'INVITATION_NOT_FOUND');
  }

  const workspaceId = lookup.workspaceId.toString();

  return withWorkspaceQuotaLock(workspaceId, async () => {
    const now = new Date();

    // Check current status before claiming so we can return accurate error reasons.
    const current = await Invitation.findOne({ tokenHash }).lean();
    if (!current) {
      throw new AppError('This invitation link is invalid.', 404, 'INVITATION_NOT_FOUND');
    }

    if (current.status === 'ACCEPTED') {
      throw new AppError(
        'This invitation has already been accepted.',
        409,
        'INVITATION_ALREADY_ACCEPTED'
      );
    }

    if (current.status === 'REVOKED') {
      throw new AppError('This invitation has been revoked.', 410, 'INVITATION_REVOKED');
    }

    if (current.status === 'EXPIRED' || current.expiresAt.getTime() <= now.getTime()) {
      await Invitation.updateOne(
        { _id: current._id, status: 'PENDING' },
        { $set: { status: 'EXPIRED' } }
      );
      throw new AppError('This invitation link has expired.', 410, 'INVITATION_EXPIRED');
    }

    // Strict email match: prevents forwarding an invite link to an unintended account.
    if (current.email.toLowerCase() !== user.email.toLowerCase()) {
      throw new AppError(
        `This invitation was sent to ${current.email}. Sign in with that email address to accept it.`,
        403,
        'INVITATION_EMAIL_MISMATCH'
      );
    }

    const existingMembership = await WorkspaceMember.findOne({
      workspaceId,
      userId: user.id,
    }).lean();
    if (existingMembership) {
      await Invitation.updateOne(
        { _id: current._id, status: 'PENDING' },
        { $set: { status: 'ACCEPTED', acceptedBy: user.id, acceptedAt: now } }
      );
      throw new AppError(
        'You are already a member of this workspace.',
        409,
        'ALREADY_MEMBER'
      );
    }

    const [subscription, currentMemberCount] = await Promise.all([
      Subscription.findOne({ workspaceId }).lean(),
      WorkspaceMember.countDocuments({ workspaceId }),
    ]);

    const effective = resolveEffectiveSubscription(subscription, now);
    const plan: PlanTier = effective.effectivePlan;
    const maxMembers = effective.limits.maxMembersPerWorkspace;

    if (currentMemberCount >= maxMembers) {
      throw new AppError(
        `This workspace has reached its ${PLANS[plan].name} plan limit of ${maxMembers} members.`,
        403,
        'PLAN_LIMIT_REACHED'
      );
    }

    // Single-use atomic claim: only one request can transition PENDING -> ACCEPTED.
    const claimed = await Invitation.findOneAndUpdate(
      { _id: current._id, status: 'PENDING', expiresAt: { $gt: now } },
      { $set: { status: 'ACCEPTED', acceptedBy: user.id, acceptedAt: now } },
      { new: true }
    );

    if (!claimed) {
      throw new AppError(
        'This invitation is no longer available.',
        409,
        'INVITATION_NOT_AVAILABLE'
      );
    }

    try {
      await WorkspaceMember.create({
        workspaceId,
        userId: user.id,
        role: claimed.role,
      });
    } catch (err) {
      // Compensating rollback scoped strictly to this exact claim (id, status, acceptedBy, acceptedAt)
      // so we never undo another successful acceptance. Skip rollback if a duplicate membership exists.
      const isDuplicateMember = (err as { code?: number } | null)?.code === 11000;
      if (!isDuplicateMember) {
        await Invitation.updateOne(
          {
            _id: claimed._id,
            status: 'ACCEPTED',
            acceptedBy: user.id,
            acceptedAt: now,
          },
          { $set: { status: 'PENDING', acceptedBy: null, acceptedAt: null } }
        );
      }
      throw err;
    }

    await User.findByIdAndUpdate(user.id, {
      $set: { activeWorkspaceId: workspaceId, onboardingCompleted: true },
    });

    const workspace = await Workspace.findById(workspaceId).lean();
    return {
      workspaceId,
      workspaceName: workspace?.name ?? 'Workspace',
      role: claimed.role,
    };
  });
}
