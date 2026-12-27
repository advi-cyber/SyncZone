import type { Model } from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { getEnv } from '../config/env';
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
import { User } from '../models/User';
import { Workspace } from '../models/Workspace';
import { WorkspaceMember } from '../models/WorkspaceMember';

export const ALL_MODELS: Array<Model<any>> = [
  User,
  Workspace,
  WorkspaceMember,
  Invitation,
  Project,
  Task,
  TaskComment,
  TaskDependency,
  Blocker,
  StandupUpdate,
  Decision,
  Notification,
  ActivityLog,
  Subscription,
  BillingEvent,
];

export interface IndexOptionMismatch {
  key: string;
  declaredName?: string;
  existingName?: string;
  differences: string[];
}

export interface IndexReportEntry {
  model: string;
  collection: string;
  declaredCount: number;
  existingCount: number;
  missingIndexes: string[];
  mismatchedIndexes: IndexOptionMismatch[];
  creationError: string | null;
}

interface DeclaredIndexOptions {
  unique?: boolean;
  sparse?: boolean;
  partialFilterExpression?: Record<string, unknown>;
  expireAfterSeconds?: number;
  name?: string;
}

interface ExistingMongoIndex {
  name?: string;
  key: Record<string, unknown>;
  unique?: boolean;
  sparse?: boolean;
  partialFilterExpression?: Record<string, unknown>;
  expireAfterSeconds?: number;
}

/**
 * Serializes an index key preserving EXACT field order.
 */
function normalizeKeyOrder(key: Record<string, unknown>): string {
  return JSON.stringify(Object.entries(key));
}

/**
 * Canonical JSON serialization sorting object keys recursively (for comparing
 * filter expressions where key order inside the expression document is insignificant).
 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b)
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function compareIndexOptions(
  declared: DeclaredIndexOptions,
  existing: ExistingMongoIndex
): string[] {
  const diffs: string[] = [];

  const declaredUnique = Boolean(declared.unique);
  const existingUnique = Boolean(existing.unique);
  if (declaredUnique !== existingUnique) {
    diffs.push(`unique: expected ${declaredUnique}, actual ${existingUnique}`);
  }

  const declaredSparse = Boolean(declared.sparse);
  const existingSparse = Boolean(existing.sparse);
  if (declaredSparse !== existingSparse) {
    diffs.push(`sparse: expected ${declaredSparse}, actual ${existingSparse}`);
  }

  if (
    declared.partialFilterExpression !== undefined ||
    existing.partialFilterExpression !== undefined
  ) {
    const expectedPfe =
      declared.partialFilterExpression !== undefined
        ? canonicalJson(declared.partialFilterExpression)
        : 'undefined';
    const actualPfe =
      existing.partialFilterExpression !== undefined
        ? canonicalJson(existing.partialFilterExpression)
        : 'undefined';
    if (expectedPfe !== actualPfe) {
      diffs.push(`partialFilterExpression: expected ${expectedPfe}, actual ${actualPfe}`);
    }
  }

  if (
    declared.expireAfterSeconds !== undefined ||
    existing.expireAfterSeconds !== undefined
  ) {
    if (declared.expireAfterSeconds !== existing.expireAfterSeconds) {
      diffs.push(
        `expireAfterSeconds: expected ${String(declared.expireAfterSeconds)}, actual ${String(existing.expireAfterSeconds)}`
      );
    }
  }

  if (declared.name !== undefined && existing.name !== declared.name) {
    diffs.push(`name: expected "${declared.name}", actual "${String(existing.name)}"`);
  }

  return diffs;
}

/**
 * Verifies every declared schema index for a single model against the actual
 * indexes currently present in MongoDB, without modifying or dropping anything.
 */
export async function verifyModelIndexes(
  model: Model<any>
): Promise<Omit<IndexReportEntry, 'creationError'>> {
  const schemaIndexes = model.schema.indexes();
  let existingDocs: ExistingMongoIndex[] = [];

  try {
    existingDocs = (await model.collection.indexes()) as ExistingMongoIndex[];
  } catch (err) {
    // NamespaceNotFound (code 26): collection has not been created yet.
    if ((err as { code?: number } | null)?.code !== 26) {
      throw err;
    }
    existingDocs = [];
  }

  const missingIndexes: string[] = [];
  const mismatchedIndexes: IndexOptionMismatch[] = [];

  for (const [fields, rawOptions] of schemaIndexes) {
    const declaredOptions = (rawOptions ?? {}) as DeclaredIndexOptions;
    const expectedKey = normalizeKeyOrder(fields);

    const sameKeyCandidates = existingDocs.filter(
      (doc) => normalizeKeyOrder(doc.key) === expectedKey
    );

    if (sameKeyCandidates.length === 0) {
      // Also detect an explicit name collision against an index with a different key spec.
      const nameCollision = declaredOptions.name
        ? existingDocs.find((doc) => doc.name === declaredOptions.name)
        : undefined;

      if (nameCollision) {
        mismatchedIndexes.push({
          key: expectedKey,
          declaredName: declaredOptions.name,
          existingName: nameCollision.name,
          differences: [
            `name "${declaredOptions.name}" already exists with key ${normalizeKeyOrder(nameCollision.key)}`,
          ],
        });
      } else {
        missingIndexes.push(expectedKey);
      }
      continue;
    }

    const perCandidateDiffs = sameKeyCandidates.map((candidate) => ({
      candidate,
      diffs: compareIndexOptions(declaredOptions, candidate),
    }));

    const hasExactMatch = perCandidateDiffs.some((item) => item.diffs.length === 0);
    if (!hasExactMatch) {
      const first = perCandidateDiffs[0];
      mismatchedIndexes.push({
        key: expectedKey,
        declaredName: declaredOptions.name,
        existingName: first.candidate.name,
        differences: first.diffs,
      });
    }
  }

  return {
    model: model.modelName,
    collection: model.collection.name,
    declaredCount: schemaIndexes.length,
    existingCount: existingDocs.length,
    missingIndexes,
    mismatchedIndexes,
  };
}

/**
 * Strictly non-destructive index initializer and verifier.
 * Uses Model.createIndexes() as the ONLY index-creation operation.
 * Never calls syncIndexes(), dropIndex(), dropIndexes(), or any automatic repair.
 */
export async function ensureAllIndexes(
  models: Array<Model<any>> = ALL_MODELS
): Promise<IndexReportEntry[]> {
  const report: IndexReportEntry[] = [];

  for (const model of models) {
    let creationError: string | null = null;
    try {
      await model.createIndexes();
    } catch (err) {
      creationError = err instanceof Error ? err.message : String(err);
    }

    const verification = await verifyModelIndexes(model);
    report.push({
      ...verification,
      creationError,
    });
  }

  return report;
}

async function runCli() {
  const env = getEnv();
  await connectDatabase(env.MONGO_URI);
  try {
    console.info('[SyncZone DB] Ensuring missing indexes non-destructively (createIndexes)...');
    const report = await ensureAllIndexes();

    let totalMissing = 0;
    let totalMismatched = 0;
    let totalErrors = 0;

    for (const entry of report) {
      totalMissing += entry.missingIndexes.length;
      totalMismatched += entry.mismatchedIndexes.length;
      if (entry.creationError) totalErrors += 1;

      const hasIssue =
        entry.missingIndexes.length > 0 ||
        entry.mismatchedIndexes.length > 0 ||
        Boolean(entry.creationError);
      const status = hasIssue ? 'ISSUE' : 'OK';

      console.info(
        `  [${status}] ${entry.model} (${entry.collection}): ${entry.existingCount} existing, ${entry.missingIndexes.length} missing, ${entry.mismatchedIndexes.length} mismatched`
      );

      if (entry.creationError) {
        console.error(`     -> Creation error: ${entry.creationError}`);
      }
      for (const missing of entry.missingIndexes) {
        console.warn(`     -> Missing index key: ${missing}`);
      }
      for (const mismatch of entry.mismatchedIndexes) {
        console.error(
          `     -> Mismatched index ${mismatch.key} (existing name: ${mismatch.existingName ?? 'unknown'}): ${mismatch.differences.join('; ')}`
        );
      }
    }

    if (totalMissing > 0 || totalMismatched > 0 || totalErrors > 0) {
      console.error(
        `[SyncZone DB] Verification failed: ${totalMissing} missing, ${totalMismatched} mismatched, ${totalErrors} creation error(s). No indexes were dropped or repaired.`
      );
      process.exitCode = 1;
    } else {
      console.info('[SyncZone DB] All declared schema indexes verified present with matching options.');
    }
  } finally {
    await disconnectDatabase();
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error('[SyncZone DB] Failed to ensure indexes:', (err as Error).message);
    process.exit(1);
  });
}
