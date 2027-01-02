import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { AI_PROVIDERS, SQUARE_ENVIRONMENTS } from '@vitalhis/shared';

const bool = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3001),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().url(),
  DATABASE_SSL: z.enum(['disable', 'verify']).default('disable'),
  // A path to a PEM file, or the PEM itself (easier to paste into a hosting panel).
  DATABASE_SSL_CA: z.string().optional(),
  // Production: the built web app (apps/web/dist), served by the API on the same origin. Empty in development.
  WEB_DIST: z.string().optional(),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: bool,
  SESSION_MAX_HOURS: z.coerce.number().int().min(1).max(24).default(12),
  LOGIN_MAX_FAILURES: z.coerce.number().int().min(3).max(20).default(5),
  LOGIN_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  TRUST_PROXY: bool,
  LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
  CLOCKIFY_API_KEY: z.string().optional(),
  CLOCKIFY_WORKSPACE_IDS: z.string().optional(),
  CLOCKIFY_API_URL: z.string().url().default('https://api.clockify.me/api/v1'),
  CLOCKIFY_REPORTS_URL: z.string().url().default('https://reports.api.clockify.me/v1'),
  CLOCKIFY_SYNC_CRON: z.string().default('*/15 * * * *'),
  CLOCKIFY_SYNC_LOOKBACK_DAYS: z.coerce.number().int().min(1).max(366).default(60),
  /** How far ahead each sync reads, so sessions booked ahead stay in step with Clockify. */
  CLOCKIFY_SYNC_LOOKAHEAD_DAYS: z.coerce.number().int().min(1).max(731).default(400),
  CLOCKIFY_DEFAULT_CURRENCY: z.string().length(3).default('CAD'),
  CLOCKIFY_LOCATION_FIELD_ID: z.string().max(64).optional(),
  CLOCKIFY_ROOM_FIELD_ID: z.string().max(64).optional(),
  CLOCKIFY_STATUS_FIELD_ID: z.string().max(64).optional(),
  CLOCKIFY_TYPE_FIELD_ID: z.string().max(64).optional(),
  CLOCKIFY_FREE_FIELD_ID: z.string().max(64).optional(),
  CLINIC_TIME_ZONE: z.string().default('America/Toronto'),
  // Invite emails. Without SMTP_URL nothing is sent and the invite link is shown to the owner to share.
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().max(200).optional(),
  // Ask VitalHIS (AI chat). One key, from any provider; empty = the chat isn't available.
  AI_PROVIDER: z.union([z.literal(''), z.enum(AI_PROVIDERS)]).optional(),
  AI_MODEL: z.string().max(100).optional(),
  AI_API_KEY: z.string().optional(),
  /** Only for AI_PROVIDER=custom: where its OpenAI-style API is. */
  AI_BASE_URL: z.union([z.literal(''), z.string().url()]).optional(),
  /** Questions each person can ask per day (clinic time). */
  AI_DAILY_LIMIT: z.coerce.number().int().min(1).max(1000).default(50),
  // Client invoices. Token and location together; without them invoices can be looked at but not made.
  SQUARE_ACCESS_TOKEN: z.string().optional(),
  SQUARE_LOCATION_ID: z.string().max(100).optional(),
  /** sandbox: Square's test account, no real family is billed. */
  SQUARE_ENVIRONMENT: z.enum(SQUARE_ENVIRONMENTS).default('sandbox'),
  // Phone alerts for Team chat (web push). Both keys together; without them no alerts are sent.
  PUSH_PUBLIC_KEY: z.string().max(200).optional(),
  PUSH_PRIVATE_KEY: z.string().max(200).optional(),
  /** Where the push services can reach whoever runs the server: a mailto: or https: address. */
  PUSH_CONTACT: z.union([z.literal(''), z.string().regex(/^(mailto:|https:\/\/)/)]).optional(),
  /** Where the web app is served, for links in emails. Defaults to the first WEB_ORIGIN. */
  APP_URL: z.union([z.literal(''), z.string().url()]).optional(),
});

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid environment configuration: ${fields}`);
  }
  const e = parsed.data;
  if (e.NODE_ENV === 'production') {
    if (!e.COOKIE_SECURE) throw new Error('COOKIE_SECURE must be true in production.');
    if (e.DATABASE_SSL !== 'verify') throw new Error('DATABASE_SSL must be "verify" in production.');
  }
  const ai = { provider: e.AI_PROVIDER || null, model: e.AI_MODEL?.trim() || null, apiKey: e.AI_API_KEY?.trim() || null, baseUrl: e.AI_BASE_URL?.replace(/\/+$/, '') || null };
  if ((ai.provider || ai.model || ai.apiKey) && !(ai.provider && ai.model && ai.apiKey)) {
    throw new Error('Set AI_PROVIDER, AI_MODEL and AI_API_KEY together, or leave all three empty.');
  }
  if ((ai.provider === 'custom') !== !!ai.baseUrl) throw new Error('AI_BASE_URL goes with AI_PROVIDER=custom, and custom needs it.');
  // Client names travel in these requests: never in the clear, except to a model on this machine.
  if (ai.baseUrl && !ai.baseUrl.startsWith('https://') && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(ai.baseUrl).hostname)) {
    throw new Error('AI_BASE_URL must use https.');
  }
  const push = { publicKey: e.PUSH_PUBLIC_KEY?.trim() || null, privateKey: e.PUSH_PRIVATE_KEY?.trim() || null, contact: e.PUSH_CONTACT?.trim() || null };
  if ((push.publicKey || push.privateKey || push.contact) && !(push.publicKey && push.privateKey && push.contact)) {
    throw new Error('Set PUSH_PUBLIC_KEY, PUSH_PRIVATE_KEY and PUSH_CONTACT together, or leave all three empty.');
  }
  const square = { token: e.SQUARE_ACCESS_TOKEN?.trim() || null, locationId: e.SQUARE_LOCATION_ID?.trim() || null };
  if (!square.token !== !square.locationId) throw new Error('Set SQUARE_ACCESS_TOKEN and SQUARE_LOCATION_ID together, or leave both empty.');
  // A test or developer copy must never bill a real family.
  if (square.token && e.SQUARE_ENVIRONMENT === 'production' && e.NODE_ENV !== 'production') throw new Error('SQUARE_ENVIRONMENT=production is only for the live server.');
  return {
    env: e.NODE_ENV,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    trustProxy: e.TRUST_PROXY,
    database: {
      url: e.DATABASE_URL,
      ssl:
        e.DATABASE_SSL === 'verify'
          ? {
              rejectUnauthorized: true,
              ...(e.DATABASE_SSL_CA ? { ca: readCa(e.DATABASE_SSL_CA) } : {}),
            }
          : false,
    },
    webOrigins: e.WEB_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean),
    cookie: {
      secure: e.COOKIE_SECURE,
      // The __Host- prefix makes browsers refuse the cookie unless it is Secure,
      // path=/ and has no Domain - so it can't leak to other subdomains.
      name: e.COOKIE_SECURE ? '__Host-vh_session' : 'vh_session',
    },
    session: {
      maxSeconds: e.SESSION_MAX_HOURS * 3600,
    },
    lockout: {
      maxFailures: e.LOGIN_MAX_FAILURES,
      lockSeconds: e.LOGIN_LOCKOUT_MINUTES * 60,
      ratePerMinute: e.LOGIN_RATE_LIMIT_PER_MINUTE,
    },
    clockify: {
      apiKey: e.CLOCKIFY_API_KEY?.trim() || null,
      workspaceIds: (e.CLOCKIFY_WORKSPACE_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
      apiUrl: e.CLOCKIFY_API_URL.replace(/\/+$/, ''),
      reportsUrl: e.CLOCKIFY_REPORTS_URL.replace(/\/+$/, ''),
      syncCron: e.CLOCKIFY_SYNC_CRON.trim(),
      lookbackDays: e.CLOCKIFY_SYNC_LOOKBACK_DAYS,
      lookaheadDays: e.CLOCKIFY_SYNC_LOOKAHEAD_DAYS,
      defaultCurrency: e.CLOCKIFY_DEFAULT_CURRENCY.toUpperCase(),
      locationFieldId: e.CLOCKIFY_LOCATION_FIELD_ID?.trim() || null,
      roomFieldId: e.CLOCKIFY_ROOM_FIELD_ID?.trim() || null,
      statusFieldId: e.CLOCKIFY_STATUS_FIELD_ID?.trim() || null,
      typeFieldId: e.CLOCKIFY_TYPE_FIELD_ID?.trim() || null,
      /** The on/off field for a free emergency cancellation. Without it, a free one is a Session Status of its own. */
      freeFieldId: e.CLOCKIFY_FREE_FIELD_ID?.trim() || null,
    },
    timeZone: e.CLINIC_TIME_ZONE,
    mail: {
      smtpUrl: e.SMTP_URL?.trim() || null,
      from: e.MAIL_FROM?.trim() || 'VitalHIS <no-reply@localhost>',
    },
    ai: { ...ai, dailyLimit: e.AI_DAILY_LIMIT },
    square: square.token && square.locationId ? { token: square.token, locationId: square.locationId, environment: e.SQUARE_ENVIRONMENT } : null,
    push: push.publicKey && push.privateKey && push.contact ? { publicKey: push.publicKey, privateKey: push.privateKey, contact: push.contact } : null,
    webDist: e.WEB_DIST?.trim() || null,
    appUrl: (e.APP_URL || e.WEB_ORIGIN.split(',')[0]!.trim()).replace(/\/+$/, ''),
  };
}

/** DATABASE_SSL_CA holds either the certificate itself or a path to it. */
export function readCa(value: string): string {
  // Hosting panels may quote the value, escape its newlines as \n, or fold it onto one line.
  const v = value.trim().replace(/^(['"])([\s\S]*)\1$/, '$2').replace(/\\n/g, '\n').trim();
  if (!v.includes('-----BEGIN')) return readFileSync(v, 'utf8');
  // Rebuild each certificate as clean PEM: header, base64 in 64-character lines, footer.
  const certs = [...v.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g)].map((m) => {
    const body = m[1]!.replace(/\s+/g, '');
    return `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`;
  });
  if (!certs.length) throw new Error('DATABASE_SSL_CA has no certificate in it.');
  return certs.join('');
}
