import mongoose, { Schema, type Document, type Model } from 'mongoose';

export type DecisionStatus = 'ACTIVE' | 'SUPERSEDED';

export interface IDecisionRevision {
  version: number;
  title: string;
  context: string;
  optionsConsidered: string;
  finalDecision: string;
  reasoning: string;
  status: DecisionStatus;
  projectId: mongoose.Types.ObjectId | null;
  editedBy: mongoose.Types.ObjectId;
  editedAt: Date;
}

export interface IDecision extends Document {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId | null;
  title: string;
  context: string;
  optionsConsidered: string;
  finalDecision: string;
  reasoning: string;
  status: DecisionStatus;
  version: number;
  createdBy: mongoose.Types.ObjectId;
  updatedBy: mongoose.Types.ObjectId;
  revisions: IDecisionRevision[];
  createdAt: Date;
  updatedAt: Date;
}

const decisionRevisionSchema = new Schema<IDecisionRevision>(
  {
    version: { type: Number, required: true, min: 1 },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    context: { type: String, required: true, trim: true, maxlength: 2000 },
    optionsConsidered: { type: String, trim: true, maxlength: 2000, default: '' },
    finalDecision: { type: String, required: true, trim: true, maxlength: 2000 },
    reasoning: { type: String, trim: true, maxlength: 2000, default: '' },
    status: { type: String, enum: ['ACTIVE', 'SUPERSEDED'], required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', default: null },
    editedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    editedAt: { type: Date, required: true },
  },
  { _id: false }
);

const decisionSchema = new Schema<IDecision>(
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
      default: null,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 160,
    },
    context: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: 2000,
    },
    optionsConsidered: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    finalDecision: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 2000,
    },
    reasoning: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: '',
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'SUPERSEDED'],
      default: 'ACTIVE',
      required: true,
    },
    version: {
      type: Number,
      default: 1,
      min: 1,
      required: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    revisions: {
      type: [decisionRevisionSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

decisionSchema.index({ workspaceId: 1, status: 1, updatedAt: -1 });
decisionSchema.index({ workspaceId: 1, projectId: 1, updatedAt: -1 });

export const Decision: Model<IDecision> =
  mongoose.models.Decision || mongoose.model<IDecision>('Decision', decisionSchema);
