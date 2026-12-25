import type { NextFunction, Request, Response } from 'express';
import { getEnv } from '../config/env';
import { User } from '../models/User';
import { AppError } from '../utils/AppError';
import { clearAuthCookie, verifyAuthToken } from '../utils/tokens';

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const env = getEnv();
    const token = req.cookies?.[env.COOKIE_NAME] as string | undefined;

    if (!token) {
      throw new AppError('Authentication required. Please sign in.', 401, 'AUTH_REQUIRED');
    }

    let payload;
    try {
      payload = verifyAuthToken(token);
    } catch {
      clearAuthCookie(res);
      throw new AppError(
        'Your session has expired or is invalid. Please sign in again.',
        401,
        'SESSION_EXPIRED'
      );
    }

    const user = await User.findById(payload.sub).select('+tokenVersion');
    if (!user) {
      clearAuthCookie(res);
      throw new AppError('Account no longer exists.', 401, 'USER_NOT_FOUND');
    }

    // Invalidate tokens minted before a password change or reset.
    if (user.tokenVersion !== payload.tokenVersion) {
      clearAuthCookie(res);
      throw new AppError(
        'Your session is no longer valid. Please sign in again.',
        401,
        'SESSION_REVOKED'
      );
    }

    req.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      jobTitle: user.jobTitle,
      avatarColor: user.avatarColor,
      activeWorkspaceId: user.activeWorkspaceId ? user.activeWorkspaceId.toString() : null,
      onboardingCompleted: user.onboardingCompleted,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };

    next();
  } catch (err) {
    next(err);
  }
}
