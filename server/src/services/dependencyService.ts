import mongoose from 'mongoose';
import { Task, type TaskPriority, type TaskStatus } from '../models/Task';
import { TaskDependency } from '../models/TaskDependency';
import type { WorkspaceRole } from '../models/WorkspaceMember';
import { emitDependencyUpdated } from '../socket/emitter';
import { AppError } from '../utils/AppError';
import { withProjectDependencyTransaction } from '../utils/dependencyLock';
import { recordActivity } from './activityService';
import { getAuthorizedProject } from './workspaceService';

export interface DependencyTaskItemDTO {
  id: string; // TaskDependency edge ID
  taskId: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: Date | null;
  createdAt: Date;
}

export interface TaskDependenciesDTO {
  taskId: string;
  prerequisites: DependencyTaskItemDTO[]; // tasks that block `taskId`
  dependents: DependencyTaskItemDTO[]; // tasks blocked by `taskId`
  incompletePrerequisiteCount: number;
  isBlocked: boolean;
}

export interface BlockingTaskSummary {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
}

interface PopulatedTaskRef {
  _id: mongoose.Types.ObjectId;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: Date | null;
}

/**
 * Checks whether adding directed edge `taskId -> dependsOnTaskId` (meaning `taskId`
 * waits on `dependsOnTaskId`) introduces any direct or transitive cycle.
 * Returns true if `taskId` is already reachable by walking prerequisite edges from `dependsOnTaskId`.
 */
export function wouldCreateCycle(
  existingEdges: Array<{ taskId: string; dependsOnTaskId: string }>,
  taskId: string,
  dependsOnTaskId: string
): boolean {
  if (taskId === dependsOnTaskId) return true;

  const adj = new Map<string, string[]>();
  for (const edge of existingEdges) {
    const list = adj.get(edge.taskId);
    if (list) {
      list.push(edge.dependsOnTaskId);
    } else {
      adj.set(edge.taskId, [edge.dependsOnTaskId]);
    }
  }

  const visited = new Set<string>();
  const stack = [dependsOnTaskId];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === taskId) return true;
    if (visited.has(current)) continue;
    visited.add(current);

    const nextNodes = adj.get(current);
    if (nextNodes) {
      for (const next of nextNodes) {
        if (!visited.has(next)) {
          stack.push(next);
        }
      }
    }
  }

  return false;
}

function serializeDependencyItem(
  edgeId: mongoose.Types.ObjectId,
  createdAt: Date,
  taskRef: PopulatedTaskRef | null
): DependencyTaskItemDTO | null {
  if (!taskRef || typeof taskRef !== 'object' || !('title' in taskRef)) {
    return null;
  }
  return {
    id: edgeId.toString(),
    taskId: taskRef._id.toString(),
    title: taskRef.title,
    status: taskRef.status,
    priority: taskRef.priority,
    dueDate: taskRef.dueDate,
    createdAt,
  };
}

export async function getIncompletePrerequisites(
  workspaceId: string,
  projectId: string,
  taskId: string
): Promise<BlockingTaskSummary[]> {
  const edges = await TaskDependency.find({ workspaceId, projectId, taskId })
    .populate<{ dependsOnTaskId: PopulatedTaskRef | null }>(
      'dependsOnTaskId',
      'title status priority'
    )
    .lean();

  const blocking: BlockingTaskSummary[] = [];
  for (const edge of edges) {
    const prereq = edge.dependsOnTaskId;
    if (prereq && typeof prereq === 'object' && 'status' in prereq && prereq.status !== 'DONE') {
      blocking.push({
        id: prereq._id.toString(),
        title: prereq.title,
        status: prereq.status,
        priority: prereq.priority,
      });
    }
  }
  return blocking;
}

export async function getTaskDependencies(
  workspaceId: string,
  projectId: string,
  taskId: string,
  actor: { id: string; role: WorkspaceRole }
): Promise<TaskDependenciesDTO> {
  await getAuthorizedProject(workspaceId, projectId, actor);

  if (!mongoose.isValidObjectId(taskId)) {
    throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
  }

  const taskExists = await Task.exists({ _id: taskId, workspaceId, projectId });
  if (!taskExists) {
    throw new AppError('Task not found in this project.', 404, 'TASK_NOT_FOUND');
  }

  const [prereqEdges, dependentEdges] = await Promise.all([
    TaskDependency.find({ workspaceId, projectId, taskId })
      .populate<{ dependsOnTaskId: PopulatedTaskRef | null }>(
        'dependsOnTaskId',
        'title status priority dueDate'
      )
      .sort({ createdAt: 1 })
      .lean(),
    TaskDependency.find({ workspaceId, projectId, dependsOnTaskId: taskId })
      .populate<{ taskId: PopulatedTaskRef | null }>('taskId', 'title status priority dueDate')
      .sort({ createdAt: 1 })
      .lean(),
  ]);

  const prerequisites = prereqEdges
    .map((e) => serializeDependencyItem(e._id, e.createdAt, e.dependsOnTaskId))
    .filter((item): item is DependencyTaskItemDTO => item !== null);

  const dependents = dependentEdges
    .map((e) => serializeDependencyItem(e._id, e.createdAt, e.taskId))
    .filter((item): item is DependencyTaskItemDTO => item !== null);

  const incompletePrerequisiteCount = prerequisites.filter((p) => p.status !== 'DONE').length;

  return {
    taskId,
    prerequisites,
    dependents,
    incompletePrerequisiteCount,
    isBlocked: incompletePrerequisiteCount > 0,
  };
}

export async function addTaskDependency(
  workspaceId: string,
  projectId: string,
  taskId: string,
  dependsOnTaskId: string,
  actor: { id: string; name?: string; role: WorkspaceRole }
): Promise<TaskDependenciesDTO> {
  const project = await getAuthorizedProject(workspaceId, projectId, actor);

  if (project.status === 'ARCHIVED') {
    throw new AppError(
      'Cannot modify dependencies inside an archived project. Restore the project first.',
      400,
      'PROJECT_ARCHIVED'
    );
  }

  if (!mongoose.isValidObjectId(taskId) || !mongoose.isValidObjectId(dependsOnTaskId)) {
    throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
  }

  if (taskId === dependsOnTaskId) {
    throw new AppError(
      'A task cannot depend on itself.',
      400,
      'SELF_DEPENDENCY'
    );
  }

  // All validation of task existence, duplicate check, cycle check, and edge insert run
  // inside one snapshot-isolated transaction serialized by the Project document write.
  const { createdEdge, taskTitle, prereqTitle } = await withProjectDependencyTransaction(
    workspaceId,
    projectId,
    async (session) => {
      // Strictly enforce same-workspace and same-project scope inside the snapshot
      // using a single query on the transaction session (no concurrent ops per session).
      const foundTasks = await Task.find({
        _id: { $in: [taskId, dependsOnTaskId] },
        workspaceId,
        projectId,
      })
        .select('title')
        .session(session)
        .lean();

      const task = foundTasks.find((t) => t._id.toString() === taskId);
      const prereqTask = foundTasks.find((t) => t._id.toString() === dependsOnTaskId);

      if (!task || !prereqTask) {
        throw new AppError(
          'Both tasks must exist in the same project and workspace.',
          404,
          'TASK_NOT_FOUND'
        );
      }

      const existingEdges = await TaskDependency.find({ workspaceId, projectId })
        .select('taskId dependsOnTaskId')
        .session(session)
        .lean();

      const normalizedEdges = existingEdges.map((e) => ({
        taskId: e.taskId.toString(),
        dependsOnTaskId: e.dependsOnTaskId.toString(),
      }));

      if (
        normalizedEdges.some(
          (e) => e.taskId === taskId && e.dependsOnTaskId === dependsOnTaskId
        )
      ) {
        throw new AppError(
          'This dependency already exists.',
          409,
          'DUPLICATE_DEPENDENCY'
        );
      }

      if (wouldCreateCycle(normalizedEdges, taskId, dependsOnTaskId)) {
        throw new AppError(
          `Adding "${prereqTask.title}" as a prerequisite would create a circular dependency.`,
          409,
          'DEPENDENCY_CYCLE'
        );
      }

      let edge;
      try {
        [edge] = await TaskDependency.create(
          [
            {
              workspaceId,
              projectId,
              taskId,
              dependsOnTaskId,
              createdBy: actor.id,
            },
          ],
          { session }
        );
      } catch (err) {
        if ((err as { code?: number } | null)?.code === 11000) {
          throw new AppError('This dependency already exists.', 409, 'DUPLICATE_DEPENDENCY');
        }
        throw err;
      }

      return {
        createdEdge: edge,
        taskTitle: task.title,
        prereqTitle: prereqTask.title,
      };
    }
  );

  await recordActivity({
    workspaceId,
    projectId,
    taskId,
    actorId: actor.id,
    action: 'DEPENDENCY_ADDED',
    entityType: 'DEPENDENCY',
    entityId: createdEdge._id.toString(),
    summary: `${actor.name || 'Team member'} marked "${taskTitle}" as dependent on "${prereqTitle}"`,
    metadata: { taskTitle, prerequisiteTitle: prereqTitle },
  });

  emitDependencyUpdated(workspaceId, projectId, actor.id, {
    taskId,
    dependsOnTaskId,
    action: 'ADDED',
  });

  return getTaskDependencies(workspaceId, projectId, taskId, actor);
}

export async function removeTaskDependency(
  workspaceId: string,
  projectId: string,
  taskId: string,
  dependsOnTaskId: string,
  actor: { id: string; name?: string; role: WorkspaceRole }
): Promise<TaskDependenciesDTO> {
  const project = await getAuthorizedProject(workspaceId, projectId, actor);

  if (project.status === 'ARCHIVED') {
    throw new AppError(
      'Cannot modify dependencies inside an archived project. Restore the project first.',
      400,
      'PROJECT_ARCHIVED'
    );
  }

  if (!mongoose.isValidObjectId(taskId) || !mongoose.isValidObjectId(dependsOnTaskId)) {
    throw new AppError('Invalid task ID.', 400, 'INVALID_TASK_ID');
  }

  const deleted = await withProjectDependencyTransaction(workspaceId, projectId, async (session) => {
    const edge = await TaskDependency.findOneAndDelete(
      {
        workspaceId,
        projectId,
        taskId,
        dependsOnTaskId,
      },
      { session }
    ).lean();

    if (!edge) {
      throw new AppError('Dependency not found in this project.', 404, 'DEPENDENCY_NOT_FOUND');
    }

    return edge;
  });

  await recordActivity({
    workspaceId,
    projectId,
    taskId,
    actorId: actor.id,
    action: 'DEPENDENCY_REMOVED',
    entityType: 'DEPENDENCY',
    entityId: deleted._id.toString(),
    summary: `${actor.name || 'Team member'} removed a task dependency`,
    metadata: { taskId, dependsOnTaskId },
  });

  emitDependencyUpdated(workspaceId, projectId, actor.id, {
    taskId,
    dependsOnTaskId,
    action: 'REMOVED',
  });

  return getTaskDependencies(workspaceId, projectId, taskId, actor);
}
