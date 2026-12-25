import crypto from 'crypto';
import { Subscription } from '../models/Subscription';
import { User } from '../models/User';
import { AppError } from './AppError';

const LOCK_TTL_MS = 5000;
const MAX_ATTEMPTS = 40;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs a quota-sensitive operation inside a short-lived atomic MongoDB lease on the
 * workspace's Subscription document. Works on both standalone MongoDB (tests) and
 * MongoDB Atlas without requiring multi-document transactions, preventing concurrent
 * requests from overshooting member or project limits.
 */
export async function withWorkspaceQuotaLock<T>(
  workspaceId: string,
  fn: () => Promise<T>
): Promise<T> {
  const lockToken = crypto.randomBytes(12).toString('hex');

  // Ensure a Subscription record exists for legacy workspaces (idempotent upsert).
  // Under concurrent first access, MongoDB's unique index on workspaceId can raise E11000
  // on the losing upsert — ignore only that duplicate-key conflict and rethrow all other errors.
  try {
    await Subscription.findOneAndUpdate(
      { workspaceId },
      {
        $setOnInsert: {
          workspaceId,
          plan: 'FREE',
          status: 'active',
          billingCycle: 'monthly',
          provider: 'none',
        },
      },
      { upsert: true, new: false }
    );
  } catch (err) {
    if ((err as { code?: number } | null)?.code !== 11000) {
      throw err;
    }
  }

  let acquired = false;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const now = new Date();
    const lockUntil = new Date(now.getTime() + LOCK_TTL_MS);

    const locked = await Subscription.findOneAndUpdate(
      {
        workspaceId,
        $or: [{ quotaLockUntil: null }, { quotaLockUntil: { $lt: now } }],
      },
      { $set: { quotaLockUntil: lockUntil, quotaLockToken: lockToken } },
      { new: true }
    ).select('_id');

    if (locked) {
      acquired = true;
      break;
    }

    await sleep(15 + Math.floor(Math.random() * 25));
  }

  if (!acquired) {
    throw new AppError(
      'Another workspace quota change is in progress. Please retry in a moment.',
      409,
      'QUOTA_LOCK_BUSY'
    );
  }

  try {
    return await fn();
  } finally {
    await Subscription.updateOne(
      { workspaceId, quotaLockToken: lockToken },
      { $set: { quotaLockUntil: null, quotaLockToken: null } }
    );
  }
}

/**
 * Same lease pattern keyed on the User document to prevent concurrent workspace creation
 * from exceeding the owner's plan limit.
 */
export async function withUserWorkspaceQuotaLock<T>(
  userId: string,
  fn: () => Promise<T>
): Promise<T> {
  const lockToken = crypto.randomBytes(12).toString('hex');
  let acquired = false;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const now = new Date();
    const lockUntil = new Date(now.getTime() + LOCK_TTL_MS);

    const locked = await User.findOneAndUpdate(
      {
        _id: userId,
        $or: [
          { workspaceQuotaLockUntil: null },
          { workspaceQuotaLockUntil: { $lt: now } },
        ],
      },
      { $set: { workspaceQuotaLockUntil: lockUntil, workspaceQuotaLockToken: lockToken } },
      { new: true }
    ).select('_id');

    if (locked) {
      acquired = true;
      break;
    }

    await sleep(15 + Math.floor(Math.random() * 25));
  }

  if (!acquired) {
    throw new AppError(
      'Another workspace creation request is in progress. Please retry in a moment.',
      409,
      'QUOTA_LOCK_BUSY'
    );
  }

  try {
    return await fn();
  } finally {
    await User.updateOne(
      { _id: userId, workspaceQuotaLockToken: lockToken },
      { $set: { workspaceQuotaLockUntil: null, workspaceQuotaLockToken: null } }
    );
  }
}
