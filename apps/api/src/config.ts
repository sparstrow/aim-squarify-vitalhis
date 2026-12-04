import { readFileSync } from 'node:fs';
import { z } from 'zod';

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
  DATABASE_SSL_CA: z.string().optional(),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: bool,
  SESSION_IDLE_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
  SESSION_MAX_HOURS: z.coerce.number().int().min(1).max(24).default(12),
  LOGIN_MAX_FAILURES: z.coerce.number().int().min(3).max(20).default(5),
  LOGIN_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  TRUST_PROXY: bool,
  LOGIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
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
              ...(e.DATABASE_SSL_CA ? { ca: readFileSync(e.DATABASE_SSL_CA, 'utf8') } : {}),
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
      idleSeconds: e.SESSION_IDLE_MINUTES * 60,
      maxSeconds: e.SESSION_MAX_HOURS * 3600,
    },
    lockout: {
      maxFailures: e.LOGIN_MAX_FAILURES,
      lockSeconds: e.LOGIN_LOCKOUT_MINUTES * 60,
      ratePerMinute: e.LOGIN_RATE_LIMIT_PER_MINUTE,
    },
  };
}
