import mongoose, { Schema, type Document, type Model } from 'mongoose';

export type NotificationType =
  | 'TASK_ASSIGNED'
  | 'TASK_UPDATED'
  | 'COMMENT_ADDED'
  | 'MENTION'
  | 'PROJECT_UPDATED'
  | 'BLOCKER_REPORTED'
  | 'BLOCKER_RESOLVED'
  | 'STANDUP_SUBMITTED'
  | 'DECISION_RECORDED'
  | 'DEADLINE_RISK';

export interface INotification extends Document {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  recipientId: mongoose.Types.ObjectId;
  actorId: mongoose.Types.ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  projectId: mongoose.Types.ObjectId | null;
  taskId: mongoose.Types.ObjectId | null;
  dedupeKey?: string;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    recipientId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    type: {
      type: String,
      enum: [
        'TASK_ASSIGNED',
        'TASK_UPDATED',
        'COMMENT_ADDED',
        'MENTION',
        'PROJECT_UPDATED',
        'BLOCKER_REPORTED',
        'BLOCKER_RESOLVED',
        'STANDUP_SUBMITTED',
        'DECISION_RECORDED',
        'DEADLINE_RISK',
      ],
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 400,
    },
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      default: null,
    },
    taskId: {
      type: Schema.Types.ObjectId,
      ref: 'Task',
      default: null,
    },
    dedupeKey: {
      type: String,
      trim: true,
      maxlength: 200,
      default: undefined,
      select: false,
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

notificationSchema.index({ recipientId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ recipientId: 1, workspaceId: 1, createdAt: -1 });
// Prevent duplicate notifications for the same recipient and event key when dedupeKey is provided.
notificationSchema.index(
  { recipientId: 1, dedupeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { dedupeKey: { $type: 'string' } },
  }
);

export const Notification: Model<INotification> =
  mongoose.models.Notification || mongoose.model<INotification>('Notification', notificationSchema);
