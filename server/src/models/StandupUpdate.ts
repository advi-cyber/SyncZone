import mongoose, { Schema, type Document, type Model } from 'mongoose';

export interface IStandupUpdate extends Document {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  standupDate: string; // YYYY-MM-DD in workspace timezone snapshot
  timezone: string; // IANA timezone snapshot at submission time
  yesterday: string;
  today: string;
  blockers: string;
  createdAt: Date;
  updatedAt: Date;
}

const standupUpdateSchema = new Schema<IStandupUpdate>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    standupDate: {
      type: String,
      required: true,
      trim: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    timezone: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
    },
    yesterday: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 2000,
    },
    today: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 2000,
    },
    blockers: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

// Enforce strictly one submission per member per workspace per local calendar day.
standupUpdateSchema.index(
  { workspaceId: 1, userId: 1, standupDate: 1 },
  { unique: true }
);
// Fast dashboard & history lookups.
standupUpdateSchema.index({ workspaceId: 1, standupDate: -1, createdAt: -1 });

export const StandupUpdate: Model<IStandupUpdate> =
  mongoose.models.StandupUpdate ||
  mongoose.model<IStandupUpdate>('StandupUpdate', standupUpdateSchema);
