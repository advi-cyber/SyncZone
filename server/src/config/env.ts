import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const optionalNonEmpty = z
  .string()
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  });

const optionalBoolean = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    return val === 'true' || val === '1';
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  HOST: z.string().min(1).default('0.0.0.0'),
  MONGO_URI: z
    .string()
    .min(1, 'MONGO_URI is required')
    .refine(
      (uri) => uri.startsWith('mongodb://') || uri.startsWith('mongodb+srv://'),
      'MONGO_URI must start with mongodb:// or mongodb+srv://'
    ),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters long'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  COOKIE_NAME: z.string().min(1).default('synczone_token'),
  CLIENT_URL: z.string().min(1).default('http://localhost:5173'),
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  PASSWORD_RESET_EXPIRES_MINUTES: z.coerce.number().int().min(5).max(120).default(15),

  // Optional Phase 5 billing & Razorpay configuration (never required to boot in dev)
  BILLING_DEMO_MODE: optionalBoolean,
  RAZORPAY_KEY_ID: optionalNonEmpty,
  RAZORPAY_KEY_SECRET: optionalNonEmpty,
  RAZORPAY_WEBHOOK_SECRET: optionalNonEmpty,
});

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | null = null;

export function getEnv(): EnvConfig {
  if (cachedEnv) {
    return cachedEnv;
  }

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(
      `Invalid environment configuration. Check server/.env against server/.env.example:\n${formatted}`
    );
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}

export function normalizeOrigin(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function getAllowedOrigins(): string[] {
  return getEnv()
    .CLIENT_URL.split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
}

export interface ProductionConfigReport {
  errors: string[];
  warnings: string[];
}

const PLACEHOLDER_SECRET_PATTERNS = [
  'replace-with-',
  'changeme',
  'your-secret',
  'example-secret',
  'placeholder',
  'default-secret',
  'supersecret',
  'dev-secret',
  'test-secret',
  'jwt-secret',
  'secret-key',
  'mysecret',
  'password',
];

const SEQUENTIAL_PATTERNS = ['0123456789', '9876543210', 'abcdefghij', 'qwertyuiop', 'asdfghjkl'];

/**
 * Basic sanity check to reject obviously weak, repeated, or predictable secrets.
 * Note: passing this check does NOT prove cryptographic entropy — generate real
 * production secrets with a CSPRNG (e.g. crypto.randomBytes(48).toString('hex')).
 */
function isObviouslyWeakJwtSecret(secret: string): boolean {
  if (secret.length < 32) {
    return true;
  }

  const lower = secret.toLowerCase();
  if (PLACEHOLDER_SECRET_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return true;
  }

  // Repeated short chunk (e.g. "abcd1234" repeated) or very few unique characters
  if (/^(.{1,8})\1+$/.test(secret) || new Set(secret).size < 8) {
    return true;
  }

  // Digits-only or common sequential/keyboard runs
  if (/^\d+$/.test(secret) || SEQUENTIAL_PATTERNS.some((seq) => lower.includes(seq))) {
    return true;
  }

  return false;
}

/**
 * Strict startup validation invoked when booting the server in production.
 * Never prints or returns secret values.
 */
export function validateProductionStartupConfig(env: EnvConfig): ProductionConfigReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (env.NODE_ENV !== 'production') {
    return { errors, warnings };
  }

  if (isObviouslyWeakJwtSecret(env.JWT_SECRET)) {
    errors.push(
      'JWT_SECRET must be at least 32 characters and must not be a placeholder, repeated, or predictable value.'
    );
  }

  const rawOrigins = env.CLIENT_URL.split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (rawOrigins.length === 0) {
    errors.push('CLIENT_URL must include at least one allowed HTTPS origin.');
  }
  for (const rawEntry of rawOrigins) {
    if (rawEntry.includes('*')) {
      errors.push('CLIENT_URL must not contain wildcard "*" when credentials are enabled.');
      continue;
    }

    if (rawEntry.includes('?') || rawEntry.includes('#')) {
      errors.push(
        `CLIENT_URL entry "${normalizeOrigin(rawEntry)}" must not contain query strings or fragments.`
      );
      continue;
    }

    const normalized = normalizeOrigin(rawEntry);
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(normalized);
    } catch {
      errors.push(`CLIENT_URL entry "${normalized}" is not a valid URL.`);
      continue;
    }

    if (parsedUrl.protocol !== 'https:') {
      errors.push(`CLIENT_URL entry "${normalized}" must use https:// in production.`);
    }

    if (parsedUrl.username !== '' || parsedUrl.password !== '') {
      errors.push(`CLIENT_URL entry "${normalized}" must not contain embedded credentials.`);
    }

    if (parsedUrl.pathname !== '/') {
      errors.push(`CLIENT_URL entry "${normalized}" must be an origin without a URL path.`);
    }

    const hostname = parsedUrl.hostname.toLowerCase();
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]') {
      errors.push(`CLIENT_URL entry "${normalized}" must not point to localhost in production.`);
    }
  }

  const hasRazorpayPair = Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
  const isLiveRazorpay = Boolean(env.RAZORPAY_KEY_ID?.startsWith('rzp_live_'));

  if ((env.RAZORPAY_KEY_ID && !env.RAZORPAY_KEY_SECRET) || (!env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET)) {
    errors.push('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must both be set together.');
  }

  if (hasRazorpayPair && !env.RAZORPAY_WEBHOOK_SECRET) {
    warnings.push(
      'Razorpay API credentials are set without RAZORPAY_WEBHOOK_SECRET. Incoming webhooks will be rejected.'
    );
  }

  if (isLiveRazorpay && env.BILLING_DEMO_MODE === true) {
    errors.push('BILLING_DEMO_MODE must not be enabled when live Razorpay credentials are configured.');
  } else if (env.BILLING_DEMO_MODE === true) {
    warnings.push('BILLING_DEMO_MODE is explicitly enabled in production. Disable before serving paying customers.');
  }

  return { errors, warnings };
}
