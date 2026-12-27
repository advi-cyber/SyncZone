import mongoose, { type ClientSession } from 'mongoose';
import { Project } from '../models/Project';
import { AppError } from './AppError';

const MAX_TX_RETRIES = 15;
const MAX_COMMIT_RETRIES = 5;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getErrorCode(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'number' ? code : undefined;
  }
  return undefined;
}

function hasErrorLabel(err: unknown, label: string): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const candidate = err as {
    hasErrorLabel?: (name: string) => boolean;
    errorLabels?: unknown;
  };
  if (typeof candidate.hasErrorLabel === 'function' && candidate.hasErrorLabel(label)) {
    return true;
  }
  if (Array.isArray(candidate.errorLabels) && candidate.errorLabels.includes(label)) {
    return true;
  }
  return false;
}

function isTransientTransactionError(err: unknown): boolean {
  if (hasErrorLabel(err, 'TransientTransactionError')) return true;
  const code = getErrorCode(err);
  return code === 112 || code === 251 || code === 244;
}

function isUnknownCommitResult(err: unknown): boolean {
  return hasErrorLabel(err, 'UnknownTransactionCommitResult');
}

function isTransactionsUnsupportedError(err: unknown): boolean {
  const code = getErrorCode(err);
  if (code === 20) return true;
  if (err instanceof Error) {
    return /transaction numbers are only allowed on a replica set/i.test(err.message);
  }
  return false;
}

async function safeAbort(session: ClientSession): Promise<void> {
  try {
    if (session.inTransaction()) {
      await session.abortTransaction();
    }
  } catch {
    // Preserve the primary error if the transaction was already aborted server-side.
  }
}

async function commitWithRetry(session: ClientSession): Promise<void> {
  for (let commitAttempt = 0; commitAttempt < MAX_COMMIT_RETRIES; commitAttempt += 1) {
    try {
      await session.commitTransaction();
      return;
    } catch (err) {
      if (isUnknownCommitResult(err) && commitAttempt < MAX_COMMIT_RETRIES - 1) {
        await sleep(15 + Math.floor(Math.random() * 25) * (commitAttempt + 1));
        continue;
      }
      throw err;
    }
  }
}

/**
 * Runs a task dependency graph mutation inside a MongoDB multi-document transaction
 * with `snapshot` read concern and `majority` write concern.
 *
 * Concurrency guarantee (on replica sets including MongoDB Atlas M0+):
 * - The very first write inside the transaction increments `Project.dependencyGraphVersion`
 *   while requiring `status: 'ACTIVE'`.
 * - This acquires a WiredTiger document-level write-conflict lock on the single `Project`
 *   document for the entire lifetime of the transaction.
 * - Any concurrent dependency mutation on the same project immediately fails with a
 *   `WriteConflict` (`TransientTransactionError`, code 112), aborts, and retries on a
 *   brand-new snapshot that includes the winning transaction's committed edges.
 * - Unlike lease locks, there is NO client-side TTL expiry gap between checking ownership
 *   and inserting an edge: if a process stalls past `transactionLifetimeLimitSeconds`,
 *   MongoDB aborts the transaction atomically and prevents commit.
 * - Mutations on separate projects touch different Project documents and proceed in parallel.
 *
 * Requires a MongoDB replica set (or mongos). Standalone deployments fail fast with
 * `503 TRANSACTIONS_UNSUPPORTED` instead of silently falling back to an unsafe lock.
 */
/**
 * Executes an operation inside a MongoDB multi-document transaction using
 * `snapshot` read concern and `majority` write concern, retrying transient
 * transaction errors / write conflicts and commit uncertainty safely.
 *
 * Requires a MongoDB replica set (including Atlas M0+) or mongos. Standalone
 * deployments fail fast with `503 TRANSACTIONS_UNSUPPORTED` instead of silently
 * falling back to an unsafe lock.
 */
export async function runSnapshotTransaction<T>(
  fn: (session: ClientSession) => Promise<T>,
  options: { busyMessage: string; busyCode: string }
): Promise<T> {
  const session = await mongoose.startSession();

  try {
    for (let attempt = 0; attempt < MAX_TX_RETRIES; attempt += 1) {
      try {
        session.startTransaction({
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' },
        });

        const result = await fn(session);
        await commitWithRetry(session);
        return result;
      } catch (err) {
        if (isTransactionsUnsupportedError(err)) {
          await safeAbort(session);
          throw new AppError(
            'This operation requires MongoDB transactions (replica set or Atlas).',
            503,
            'TRANSACTIONS_UNSUPPORTED'
          );
        }

        await safeAbort(session);

        if (isTransientTransactionError(err)) {
          if (attempt < MAX_TX_RETRIES - 1) {
            const backoffMs = Math.min(250, 15 * (attempt + 1)) + Math.floor(Math.random() * 25);
            await sleep(backoffMs);
            continue;
          }
          throw new AppError(options.busyMessage, 409, options.busyCode);
        }

        throw err;
      }
    }

    throw new AppError(options.busyMessage, 409, options.busyCode);
  } finally {
    try {
      await session.endSession();
    } catch {
      // Never mask primary operation errors during session cleanup.
    }
  }
}

export async function withProjectDependencyTransaction<T>(
  workspaceId: string,
  projectId: string,
  fn: (session: ClientSession) => Promise<T>
): Promise<T> {
  return runSnapshotTransaction(
    async (session) => {
      // First write serializes all dependency mutations for this project and
      // enforces ACTIVE status atomically against concurrent archive requests.
      const lockedProject = await Project.findOneAndUpdate(
        { _id: projectId, workspaceId, status: 'ACTIVE' },
        { $inc: { dependencyGraphVersion: 1 } },
        { new: true, session, timestamps: false }
      ).select('_id');

      if (!lockedProject) {
        const existing = await Project.findOne({ _id: projectId, workspaceId })
          .select('status')
          .session(session)
          .lean();

        if (existing?.status === 'ARCHIVED') {
          throw new AppError(
            'Cannot modify dependencies inside an archived project. Restore the project first.',
            400,
            'PROJECT_ARCHIVED'
          );
        }
        throw new AppError('Project not found.', 404, 'PROJECT_NOT_FOUND');
      }

      return fn(session);
    },
    {
      busyMessage:
        'Another dependency update is in progress for this project. Please retry in a moment.',
      busyCode: 'DEPENDENCY_LOCK_BUSY',
    }
  );
}
