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
