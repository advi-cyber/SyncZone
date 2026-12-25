import mongoose, { Schema, type Document, type Model } from 'mongoose';

export interface IUser extends Document {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  jobTitle: string;
  avatarColor: string;
  activeWorkspaceId: mongoose.Types.ObjectId | null;
  onboardingCompleted: boolean;
  tokenVersion: number;
  passwordResetTokenHash: string | null;
  passwordResetExpiresAt: Date | null;
  lastLoginAt: Date | null;
  workspaceQuotaLockUntil: Date | null;
  workspaceQuotaLockToken: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const AVATAR_COLORS = [
  '#2563EB', // blue
  '#0D9488', // teal
  '#059669', // emerald
  '#D97706', // amber
  '#DC2626', // red
  '#4F46E5', // indigo
  '#0284C7', // sky
  '#334155', // slate
];

export function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) % AVATAR_COLORS.length;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

const userSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 160,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    jobTitle: {
      type: String,
      trim: true,
      maxlength: 80,
      default: '',
    },
    avatarColor: {
      type: String,
      default: '#2563EB',
    },
    activeWorkspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      default: null,
    },
    onboardingCompleted: {
      type: Boolean,
      default: false,
    },
    tokenVersion: {
      type: Number,
      default: 0,
      select: false,
    },
    passwordResetTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    passwordResetExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    workspaceQuotaLockUntil: {
      type: Date,
      default: null,
      select: false,
    },
    workspaceQuotaLockToken: {
      type: String,
      default: null,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

userSchema.index({ passwordResetTokenHash: 1 }, { sparse: true });

export const User: Model<IUser> = mongoose.models.User || mongoose.model<IUser>('User', userSchema);
