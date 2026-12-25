import type { Request, Response } from 'express';
import {
  changeUserPassword,
  completeUserOnboarding,
  deleteUserAccount,
  loginUser,
  registerUser,
  requestPasswordReset,
  resetUserPassword,
  updateUserProfile,
} from '../services/authService';
import { listUserWorkspaces } from '../services/workspaceService';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';
import { clearAuthCookie, setAuthCookie } from '../utils/tokens';

export const register = asyncHandler(async (req: Request, res: Response) => {
  const { user, token } = await registerUser(req.body);
  setAuthCookie(res, token);
  sendSuccess(res, { user, workspaces: [] }, 201, 'Account created successfully.');
});

export const login = asyncHandler(async (req: Request, res: Response) => {
  const { user, token } = await loginUser(req.body);
  setAuthCookie(res, token);
  const workspaces = await listUserWorkspaces(user.id);
  sendSuccess(res, { user, workspaces }, 200, 'Signed in successfully.');
});

export const logout = asyncHandler(async (_req: Request, res: Response) => {
  clearAuthCookie(res);
  sendSuccess(res, { loggedOut: true }, 200, 'Signed out successfully.');
});

export const getMe = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const workspaces = await listUserWorkspaces(req.user.id);
  sendSuccess(res, { user: req.user, workspaces });
});

export const updateProfile = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const user = await updateUserProfile(req.user.id, req.body);
  sendSuccess(res, { user }, 200, 'Profile updated successfully.');
});

export const changePassword = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const { user, token } = await changeUserPassword(req.user.id, req.body);
  setAuthCookie(res, token);
  sendSuccess(res, { user }, 200, 'Password changed successfully.');
});

export const forgotPassword = asyncHandler(async (req: Request, res: Response) => {
  await requestPasswordReset(req.body.email);
  sendSuccess(
    res,
    { requested: true },
    200,
    'If an account exists with that email, password reset instructions have been prepared.'
  );
});

export const resetPassword = asyncHandler(async (req: Request, res: Response) => {
  await resetUserPassword(req.body);
  clearAuthCookie(res);
  sendSuccess(res, { reset: true }, 200, 'Your password has been reset. Please sign in.');
});

export const completeOnboarding = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  const user = await completeUserOnboarding(req.user.id);
  sendSuccess(res, { user }, 200, 'Onboarding completed.');
});

export const deleteAccount = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) {
    throw new AppError('Authentication required.', 401, 'AUTH_REQUIRED');
  }
  await deleteUserAccount(req.user.id, req.body.password);
  clearAuthCookie(res);
  sendSuccess(res, { deleted: true }, 200, 'Your account has been permanently deleted.');
});
