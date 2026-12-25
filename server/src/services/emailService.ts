import { getEnv } from '../config/env';

export interface PasswordResetEmailPayload {
  to: string;
  recipientName: string;
  resetUrl: string;
  expiresInMinutes: number;
}

/**
 * Email provider abstraction.
 * In development without SMTP/Resend credentials, messages are written to the
 * server console instead of pretending an external email was sent.
 * Production deployments can plug in Nodemailer, Resend, or Postmark here.
 */
export async function sendPasswordResetEmail(payload: PasswordResetEmailPayload): Promise<void> {
  const env = getEnv();

  if (env.NODE_ENV === 'test') {
    return;
  }

  if (env.NODE_ENV === 'development') {
    console.info(
      [
        '',
        '============================================================',
        '[SyncZone DEV EMAIL — NO REAL EMAIL SENT]',
        `To: ${payload.recipientName} <${payload.to}>`,
        `Subject: Reset your SyncZone password`,
        `Reset link (expires in ${payload.expiresInMinutes} min):`,
        payload.resetUrl,
        '============================================================',
        '',
      ].join('\n')
    );
    return;
  }

  // Production safeguard: do not silently log secrets or fake delivery.
  console.warn(
    '[SyncZone Email] No outbound email provider is configured in production. Configure SMTP or an email API inside server/src/services/emailService.ts.'
  );
}

export interface WorkspaceInvitationEmailPayload {
  to: string;
  workspaceName: string;
  inviterName: string;
  role: 'ADMIN' | 'MEMBER';
  inviteUrl: string;
  expiresInDays: number;
}

/**
 * Sends a workspace invitation via the configured email provider.
 * In development mode, logs the invite URL cleanly to the server console without
 * claiming a real email was sent. In production, never logs tokens or invite URLs.
 */
export async function sendWorkspaceInvitationEmail(
  payload: WorkspaceInvitationEmailPayload
): Promise<void> {
  const env = getEnv();

  if (env.NODE_ENV === 'test') {
    return;
  }

  if (env.NODE_ENV === 'development') {
    console.info(
      [
        '',
        '============================================================',
        '[SyncZone DEV INVITATION — NO REAL EMAIL SENT]',
        `To: ${payload.to}`,
        `Workspace: ${payload.workspaceName} (role: ${payload.role})`,
        `Invited by: ${payload.inviterName}`,
        `Accept link (expires in ${payload.expiresInDays} days):`,
        payload.inviteUrl,
        '============================================================',
        '',
      ].join('\n')
    );
    return;
  }

  // Production safeguard: never print invite tokens or URLs to logs.
  console.warn(
    '[SyncZone Email] Workspace invitation email provider is not configured in production.'
  );
}
