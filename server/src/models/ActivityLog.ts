import mongoose, { Schema, type Document, type Model } from 'mongoose';

export type ActivityAction =
  | 'PROJECT_CREATED'
  | 'PROJECT_UPDATED'
  | 'PROJECT_ARCHIVED'
  | 'PROJECT_RESTORED'
  | 'TASK_CREATED'
  | 'TASK_UPDATED'
  | 'TASK_STATUS_CHANGED'
  | 'TASK_ASSIGNED'
  | 'TASK_DELETED'
  | 'COMMENT_ADDED'
  | 'COMMENT_DELETED'
  | 'DEPENDENCY_ADDED'
  | 'DEPENDENCY_REMOVED'
  | 'BLOCKER_REPORTED'
  | 'BLOCKER_UPDATED'
  | 'BLOCKER_RESOLVED';

export type ActivityEntityType = 'PROJECT' | 'TASK' | 'COMMENT' | 'DEPENDENCY' | 'BLOCKER';

export interface IActivityLog extends Document {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  taskId: mongoose.Types.ObjectId | null;
  actorId: mongoose.Types.ObjectId;
  action: ActivityAction;
  entityType: ActivityEntityType;
  entityId: mongoose.Types.ObjectId;
  summary: string;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: Date;
}

const activityLogSchema = new Schema<IActivityLog>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
    taskId: {
      type: Schema.Types.ObjectId,
      ref: 'Task',
      default: null,
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    action: {
      type: String,
      enum: [
        'PROJECT_CREATED',
        'PROJECT_UPDATED',
        'PROJECT_ARCHIVED',
        'PROJECT_RESTORED',
        'TASK_CREATED',
        'TASK_UPDATED',
        'TASK_STATUS_CHANGED',
        'TASK_ASSIGNED',
        'TASK_DELETED',
        'COMMENT_ADDED',
        'COMMENT_DELETED',
        'DEPENDENCY_ADDED',
        'DEPENDENCY_REMOVED',
        'BLOCKER_REPORTED',
        'BLOCKER_UPDATED',
        'BLOCKER_RESOLVED',
      ],
      required: true,
    },
    entityType: {
      type: String,
      enum: ['PROJECT', 'TASK', 'COMMENT', 'DEPENDENCY', 'BLOCKER'],
      required: true,
    },
    entityId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    summary: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    // Activity logs are immutable audit entries; only createdAt is needed.
    timestamps: { createdAt: true, updatedAt: false },
  }
);

activityLogSchema.index({ workspaceId: 1, projectId: 1, createdAt: -1 });
activityLogSchema.index({ workspaceId: 1, projectId: 1, taskId: 1, createdAt: -1 });

export const ActivityLog: Model<IActivityLog> =
  mongoose.models.ActivityLog || mongoose.model<IActivityLog>('ActivityLog', activityLogSchema);
