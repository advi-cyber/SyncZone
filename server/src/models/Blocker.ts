import mongoose, { Schema, type Document, type Model } from 'mongoose';

export type BlockerStatus = 'OPEN' | 'RESOLVED';
export type BlockerSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface IBlocker extends Document {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  taskId: mongoose.Types.ObjectId;
  reason: string;
  severity: BlockerSeverity;
  status: BlockerStatus;
  reportedBy: mongoose.Types.ObjectId;
  resolvedBy: mongoose.Types.ObjectId | null;
  resolvedAt: Date | null;
  resolutionNote: string;
  createdAt: Date;
  updatedAt: Date;
}

const blockerSchema = new Schema<IBlocker>(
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
      required: true,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: 500,
    },
    severity: {
      type: String,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
      default: 'MEDIUM',
      required: true,
    },
    status: {
      type: String,
      enum: ['OPEN', 'RESOLVED'],
      default: 'OPEN',
      required: true,
    },
    reportedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    resolvedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
    resolutionNote: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

// Project blocker panel filtered by status, newest first.
blockerSchema.index({ workspaceId: 1, projectId: 1, status: 1, createdAt: -1 });
// Task blocker lookup & Kanban active-blocker aggregation.
blockerSchema.index({ workspaceId: 1, projectId: 1, taskId: 1, status: 1 });
// Workspace-wide blockers dashboard.
blockerSchema.index({ workspaceId: 1, status: 1, createdAt: -1 });

export const Blocker: Model<IBlocker> =
  mongoose.models.Blocker || mongoose.model<IBlocker>('Blocker', blockerSchema);
