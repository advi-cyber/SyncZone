import mongoose, { Schema, type Document, type Model } from 'mongoose';

export interface ITaskDependency extends Document {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  taskId: mongoose.Types.ObjectId; // dependent task (blocked by dependsOnTaskId)
  dependsOnTaskId: mongoose.Types.ObjectId; // prerequisite task (blocks taskId)
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
}

const taskDependencySchema = new Schema<ITaskDependency>(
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
    dependsOnTaskId: {
      type: Schema.Types.ObjectId,
      ref: 'Task',
      required: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

// Prevent duplicate dependency edges in the same workspace.
taskDependencySchema.index(
  { workspaceId: 1, taskId: 1, dependsOnTaskId: 1 },
  { unique: true }
);
// Fast prerequisite lookup (what blocks taskId?).
taskDependencySchema.index({ workspaceId: 1, projectId: 1, taskId: 1 });
// Fast downstream lookup (what does dependsOnTaskId block?).
taskDependencySchema.index({ workspaceId: 1, projectId: 1, dependsOnTaskId: 1 });

export const TaskDependency: Model<ITaskDependency> =
  mongoose.models.TaskDependency ||
  mongoose.model<ITaskDependency>('TaskDependency', taskDependencySchema);
