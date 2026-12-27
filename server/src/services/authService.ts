import bcrypt from 'bcryptjs';
import { getAllowedOrigins, getEnv } from '../config/env';
import { ActivityLog } from '../models/ActivityLog';
import { BillingEvent } from '../models/BillingEvent';
import { Blocker } from '../models/Blocker';
import { Decision } from '../models/Decision';
import { Invitation } from '../models/Invitation';
import { Notification } from '../models/Notification';
import { Project } from '../models/Project';
import { StandupUpdate } from '../models/StandupUpdate';
import { Subscription } from '../models/Subscription';
import { Task } from '../models/Task';
import { TaskComment } from '../models/TaskComment';
import { TaskDependency } from '../models/TaskDependency';
import { User, pickAvatarColor, type IUser } from '../models/User';
import { Workspace } from '../models/Workspace';
import { WorkspaceMember } from '../models/WorkspaceMember';
import { disconnectUserSockets } from '../socket/emitter';
import { AppError } from '../utils/AppError';
import { generateSecureToken, hashToken, signAuthToken } from '../utils/tokens';
import { sendPasswordResetEmail } from './emailService';

export interface PublicUserDTO {
  id: string;
  name: string;
  email: string;
  jobTitle: string;
  avatarColor: string;
  activeWorkspaceId: string | null;
  onboardingCompleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export function serializeUser(user: IUser): PublicUserDTO {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    jobTitle: user.jobTitle,
    avatarColor: user.avatarColor,
    activeWorkspaceId: user.activeWorkspaceId ? user.activeWorkspaceId.toString() : null,
    onboardingCompleted: user.onboardingCompleted,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export async function registerUser(input: { name: string; email: string; password: string }) {
  const env = getEnv();
  const existing = await User.findOne({ email: input.email }).lean();
  if (existing) {
    throw new AppError(
      'An account with this email address already exists.',
      409,
      'EMAIL_ALREADY_EXISTS'
    );
  }

  const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_SALT_ROUNDS);
  const user = await User.create({
    name: input.name,
    email: input.email,
    passwordHash,
    avatarColor: pickAvatarColor(input.email),
    tokenVersion: 0,
    lastLoginAt: new Date(),
  });

  const token = signAuthToken({
    sub: user._id.toString(),
    email: user.email,
    tokenVersion: 0,
  });

  return { user: serializeUser(user), token };
}

export async function loginUser(input: { email: string; password: string }) {
  const user = await User.findOne({ email: input.email }).select('+passwordHash +tokenVersion');
  if (!user) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  const isPasswordValid = await bcrypt.compare(input.password, user.passwordHash);
  if (!isPasswordValid) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  user.lastLoginAt = new Date();
  await user.save();

  const token = signAuthToken({
    sub: user._id.toString(),
    email: user.email,
    tokenVersion: user.tokenVersion,
  });

  return { user: serializeUser(user), token };
}

export async function updateUserProfile(
  userId: string,
  input: { name: string; jobTitle: string }
) {
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: { name: input.name, jobTitle: input.jobTitle } },
    { new: true, runValidators: true }
  );

  if (!user) {
    throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');
  }

  return serializeUser(user);
}

export async function changeUserPassword(
  userId: string,
  input: { currentPassword: string; newPassword: string }
) {
  const env = getEnv();
  const user = await User.findById(userId).select('+passwordHash +tokenVersion');
  if (!user) {
    throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');
  }

  const matches = await bcrypt.compare(input.currentPassword, user.passwordHash);
  if (!matches) {
    throw new AppError('Your current password is incorrect.', 400, 'INVALID_CURRENT_PASSWORD');
  }

  user.passwordHash = await bcrypt.hash(input.newPassword, env.BCRYPT_SALT_ROUNDS);
  user.tokenVersion += 1;
  await user.save();

  // Issue a fresh session token so the active user remains signed in.
  const token = signAuthToken({
    sub: user._id.toString(),
    email: user.email,
    tokenVersion: user.tokenVersion,
  });

  return { user: serializeUser(user), token };
}

export async function requestPasswordReset(email: string): Promise<{ devResetUrl?: string }> {
  const env = getEnv();
  const user = await User.findOne({ email }).select(
    '+passwordResetTokenHash +passwordResetExpiresAt'
  );

  // Always succeed silently if the email is unknown to prevent user enumeration.
  if (!user) {
    return {};
  }

  const rawToken = generateSecureToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + env.PASSWORD_RESET_EXPIRES_MINUTES * 60 * 1000);

  user.passwordResetTokenHash = tokenHash;
  user.passwordResetExpiresAt = expiresAt;
  await user.save();

  const clientBase = getAllowedOrigins()[0] ?? 'http://localhost:5173';
  const resetUrl = `${clientBase.replace(/\/$/, '')}/reset-password?token=${rawToken}`;

  await sendPasswordResetEmail({
    to: user.email,
    recipientName: user.name,
    resetUrl,
    expiresInMinutes: env.PASSWORD_RESET_EXPIRES_MINUTES,
  });

  return {};
}

export async function resetUserPassword(input: { token: string; password: string }) {
  const env = getEnv();
  const tokenHash = hashToken(input.token);

  const user = await User.findOne({
    passwordResetTokenHash: tokenHash,
    passwordResetExpiresAt: { $gt: new Date() },
  }).select('+passwordHash +tokenVersion +passwordResetTokenHash +passwordResetExpiresAt');

  if (!user) {
    throw new AppError(
      'This password reset link is invalid or has expired.',
      400,
      'INVALID_RESET_TOKEN'
    );
  }

  user.passwordHash = await bcrypt.hash(input.password, env.BCRYPT_SALT_ROUNDS);
  user.tokenVersion += 1;
  user.passwordResetTokenHash = null;
  user.passwordResetExpiresAt = null;
  await user.save();

  return serializeUser(user);
}

export async function completeUserOnboarding(userId: string) {
  const user = await User.findByIdAndUpdate(
    userId,
    { $set: { onboardingCompleted: true } },
    { new: true }
  );
  if (!user) {
    throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');
  }
  return serializeUser(user);
}

export async function deleteUserAccount(userId: string, password: string) {
  const user = await User.findById(userId).select('+passwordHash');
  if (!user) {
    throw new AppError('Account not found.', 404, 'USER_NOT_FOUND');
  }

  const matches = await bcrypt.compare(password, user.passwordHash);
  if (!matches) {
    throw new AppError('Password is incorrect. Account was not deleted.', 400, 'INVALID_PASSWORD');
  }

  // Safeguard: prevent orphaning workspaces that contain other members.
  const ownedWorkspaces = await Workspace.find({ ownerId: user._id }).lean();
  for (const ws of ownedWorkspaces) {
    const otherMemberCount = await WorkspaceMember.countDocuments({
      workspaceId: ws._id,
      userId: { $ne: user._id },
    });
    if (otherMemberCount > 0) {
      throw new AppError(
        `Cannot delete account while you own workspace "${ws.name}" with other members. Transfer ownership first.`,
        409,
        'OWNED_WORKSPACE_HAS_MEMBERS'
      );
    }
  }

  const ownedIds = ownedWorkspaces.map((ws) => ws._id);
  if (ownedIds.length > 0) {
    await Decision.deleteMany({ workspaceId: { $in: ownedIds } });
    await StandupUpdate.deleteMany({ workspaceId: { $in: ownedIds } });
    await Blocker.deleteMany({ workspaceId: { $in: ownedIds } });
    await TaskDependency.deleteMany({ workspaceId: { $in: ownedIds } });
    await TaskComment.deleteMany({ workspaceId: { $in: ownedIds } });
    await ActivityLog.deleteMany({ workspaceId: { $in: ownedIds } });
    await Notification.deleteMany({ workspaceId: { $in: ownedIds } });
    await Task.deleteMany({ workspaceId: { $in: ownedIds } });
    await Invitation.deleteMany({ workspaceId: { $in: ownedIds } });
    await Project.deleteMany({ workspaceId: { $in: ownedIds } });
    await BillingEvent.deleteMany({ workspaceId: { $in: ownedIds } });
    await Subscription.deleteMany({ workspaceId: { $in: ownedIds } });
    await WorkspaceMember.deleteMany({ workspaceId: { $in: ownedIds } });
    await Workspace.deleteMany({ _id: { $in: ownedIds } });
  }

  // Clean up only the deleted user's own notifications, memberships, task assignments,
  // and stale mention references elsewhere — never delete other users' comments,
  // notifications, or project activity logs in shared workspaces.
  await Notification.deleteMany({ recipientId: user._id });
  await TaskComment.updateMany(
    { mentionedUserIds: user._id },
    { $pull: { mentionedUserIds: user._id } }
  );
  await WorkspaceMember.deleteMany({ userId: user._id });
  await Task.updateMany({ assigneeId: user._id }, { $set: { assigneeId: null } });
  await Project.updateMany({ memberIds: user._id }, { $pull: { memberIds: user._id } });
  await User.deleteOne({ _id: user._id });
  await disconnectUserSockets(user._id.toString());
}
