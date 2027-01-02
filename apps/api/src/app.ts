import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import type { ApiError } from '@vitalhis/shared';
import type { Config } from './config.ts';
import type { Db } from './db/pool.ts';
import { authPlugin, CSRF_HEADER } from './auth/plugin.ts';
import { HttpError } from './lib/errors.ts';
import { authRoutes } from './routes/auth.ts';
import { auditRoutes } from './routes/audit.ts';
import { recordChangeRoutes } from './routes/record-changes.ts';
import { changeActor } from './lib/change-actor.ts';
import { healthRoutes } from './routes/health.ts';
import { appointmentRoutes } from './routes/appointments.ts';
import { clockifyConfigured, type Jobs } from './jobs/index.ts';
import { appointmentEditRoutes } from './routes/appointment-edit.ts';
import { sessionWarningRoutes } from './routes/session-warnings.ts';
import { clientRoutes } from './routes/clients.ts';
import { serviceResumeRoutes } from './routes/service-resume.ts';
import { staffRoutes } from './routes/staff.ts';
import { staffProfileRoutes } from './routes/staff-profile.ts';
import { locationRoutes } from './routes/locations.ts';
import { holidayRoutes } from './routes/holidays.ts';
import { timeOffRoutes } from './routes/time-off.ts';
import { hoursRequestRoutes } from './routes/hours-requests.ts';
import { clientGoalRoutes } from './routes/client-goals.ts';
import { clientContactRoutes } from './routes/client-contacts.ts';
import { standingSessionRoutes } from './routes/standing-sessions.ts';
import { caseloadRoutes } from './routes/caseload.ts';
import { standingSessionListRoutes } from './routes/standing-session-list.ts';
import { autoScheduleRoutes } from './routes/auto-schedule.ts';
import { draftWeekRoutes } from './routes/draft-weeks.ts';
import { programRoutes } from './routes/programs.ts';
import { notificationRoutes } from './routes/notifications.ts';
import { myNotificationRoutes } from './routes/my-notifications.ts';
import { amountsCheckRoutes } from './routes/amounts-check.ts';
import { cancellationsRoutes } from './routes/cancellations.ts';
import { serviceRoutes } from './routes/services.ts';
import { invoiceRoutes } from './routes/invoices.ts';
import { createSquareClient, type SquareClient } from './square/client.ts';
import { calendarRoutes } from './routes/calendar.ts';
import { tableViewRoutes } from './routes/table-views.ts';
import { clientCreateRoutes } from './routes/client-create.ts';
import { createClockifyClient, type ClockifyClient } from './clockify/client.ts';
import { accessRoutes } from './routes/access.ts';
import { userRoutes } from './routes/users.ts';
import { rolesRoutes } from './routes/roles.ts';
import { jobRoutes } from './routes/jobs.ts';
import { clinicSettingsRoutes } from './routes/clinic-settings.ts';
import { exclusionRoutes } from './routes/exclusions.ts';
import { genderRuleRoutes } from './routes/gender-rule.ts';
import { slotFinderRoutes } from './routes/slot-finder.ts';
import { therapistPickerRoutes } from './routes/therapist-picker.ts';
import { coverRoutes } from './routes/cover.ts';
import { clientAvailabilityRoutes } from './routes/client-availability.ts';
import { scheduleProposalRoutes } from './routes/schedule-proposals.ts';
import { notesRoutes } from './routes/notes.ts';
import { aiChatRoutes } from './routes/ai-chat.ts';
import { connectorRoutes } from './routes/connector.ts';
import { chatRoutes } from './routes/chat.ts';
import { createPushSender, type PushSender } from './lib/push.ts';
import { createAi, type Ai } from './lib/ai.ts';
import { createMailer, type Mailer } from './mail/mailer.ts';

export async function buildApp({
  config,
  db,
  jobs = null,
  clockify,
  mailer,
  ai,
  push,
  square,
}: {
  config: Config;
  db: Db;
  /** Background jobs; null when Clockify isn't configured (and in most tests). */
  jobs?: (Pick<Jobs, 'requestClockifySync'> & Partial<Pick<Jobs, 'applySchedules' | 'requestRun'>>) | null;
  /** Clockify API for edits. Defaults to the real one when configured; tests pass a fake. */
  clockify?: ClockifyClient | null;
  /** Sends invite emails. Defaults to SMTP when configured; tests pass a fake. */
  mailer?: Mailer | null;
  /** The AI behind Ask VitalHIS. Defaults to the configured provider; tests and the demo pass a stand-in. */
  ai?: Ai | null;
  /** Sends phone alerts. Defaults to web push when configured; tests pass a stand-in. */
  push?: PushSender | null;
  /** Square, for client invoices. Defaults to the real one when configured; tests and the demo pass a stand-in. */
  square?: SquareClient | null;
}) {
  const clockifyClient =
    clockify !== undefined
      ? clockify
      : clockifyConfigured(config)
        ? createClockifyClient({ apiKey: config.clockify.apiKey!, apiUrl: config.clockify.apiUrl, reportsUrl: config.clockify.reportsUrl })
        : null;
  const app = Fastify({
    trustProxy: config.trustProxy,
    genReqId: () => randomUUID(),
    logger: {
      level: config.logLevel,
      // Never log credentials or session tokens. Bodies aren't logged at all,
      // which keeps PHI out of the logs.
      redact: {
        paths: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]', '*.password'],
        censor: '[redacted]',
      },
    },
  });

  await app.register(helmet);
  await app.register(cors, {
    origin: config.webOrigins,
    credentials: true,
    allowedHeaders: ['content-type', CSRF_HEADER],
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  // API responses may contain PHI: never let browsers or proxies cache them.
  // The web app's own files (served in production, see below) set their own caching.
  app.addHook('onSend', async (req, reply, payload) => {
    if (!config.webDist || req.url.startsWith('/api')) reply.header('cache-control', 'no-store');
    return payload;
  });

  app.setErrorHandler((error, req, reply) => {
    const err = error as Error & { statusCode?: number };
    let status = 500;
    let body: ApiError = { error: { code: 'internal', message: 'Something went wrong. Please try again.' } };
    if (err instanceof HttpError) {
      status = err.statusCode;
      body = { error: { code: err.code, message: err.message } };
    } else if (err instanceof ZodError) {
      status = 400;
      // Field names only - submitted values may be PHI.
      const fields = [...new Set(err.issues.map((i) => i.path.join('.') || 'body'))].join(', ');
      body = { error: { code: 'validation_failed', message: `Check these fields: ${fields}.` } };
    } else if (err.statusCode === 429) {
      status = 429;
      body = { error: { code: 'rate_limited', message: 'Too many requests. Wait a minute and try again.' } };
    } else if (err.statusCode && err.statusCode < 500) {
      status = err.statusCode;
      body = { error: { code: 'bad_request', message: 'The request could not be processed.' } };
    }
    if (status >= 500) req.log.error({ err: { type: err.name, message: err.message, stack: err.stack } }, 'request failed');
    return reply.code(status).send(body);
  });

  // Production serves the built web app from here, so the app and /api share one origin (the
  // SameSite=Strict cookie needs that). Unknown non-API GETs get index.html: the router takes over.
  if (config.webDist) {
    await app.register(fastifyStatic, {
      root: config.webDist,
      wildcard: false,
      index: false,
      setHeaders: (res, filePath) => {
        // Vite fingerprints everything under /assets, so it can be cached for good.
        res.header('cache-control', /[\\/]assets[\\/]/.test(filePath) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (config.webDist && req.method === 'GET' && !req.url.startsWith('/api')) {
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    }
    return reply.code(404).send({ error: { code: 'not_found', message: 'Not found.' } } satisfies ApiError);
  });

  await app.register(authPlugin, { config, db });
  // Field changes are logged against whoever is signed in. preHandler, so the body is already read
  // and the context holds through the route.
  app.addHook('preHandler', (req, _reply, done) => {
    changeActor.run(() => ({ email: req.auth?.user.email ?? null, source: req.auth?.apiKeyId ? 'Assistant' : 'App' }), done);
  });
  await app.register(healthRoutes, { db });
  await app.register(authRoutes, { config, db });
  await app.register(auditRoutes, { config, db });
  await app.register(recordChangeRoutes, { config, db });
  await app.register(appointmentRoutes, { config, db, jobs });
  await app.register(sessionWarningRoutes, { config, db });
  await app.register(appointmentEditRoutes, { config, db, jobs, clockify: clockifyClient });
  await app.register(clientRoutes, { config, db });
  await app.register(clientCreateRoutes, { config, db, clockify: clockifyClient });
  await app.register(serviceResumeRoutes, { config, db, jobs, clockify: clockifyClient });
  await app.register(staffRoutes, { config, db });
  await app.register(staffProfileRoutes, { config, db });
  await app.register(caseloadRoutes, { config, db });
  await app.register(locationRoutes, { config, db });
  await app.register(holidayRoutes, { config, db, clockify: clockifyClient });
  await app.register(timeOffRoutes, { config, db });
  await app.register(hoursRequestRoutes, { config, db });
  await app.register(clientGoalRoutes, { config, db });
  await app.register(clientContactRoutes, { config, db });
  await app.register(standingSessionRoutes, { config, db });
  await app.register(standingSessionListRoutes, { config, db });
  await app.register(autoScheduleRoutes, { config, db });
  await app.register(draftWeekRoutes, { config, db, jobs, clockify: clockifyClient });
  await app.register(programRoutes, { config, db, jobs, clockify: clockifyClient });
  await app.register(notificationRoutes, { config, db });
  await app.register(myNotificationRoutes, { config, db });
  await app.register(serviceRoutes, { config, db });
  await app.register(amountsCheckRoutes, { config, db });
  await app.register(cancellationsRoutes, { config, db });
  await app.register(invoiceRoutes, { config, db, square: square !== undefined ? square : config.square ? createSquareClient(config.square) : null });
  await app.register(calendarRoutes, { config, db });
  await app.register(tableViewRoutes, { db });
  await app.register(rolesRoutes, { config, db });
  await app.register(clinicSettingsRoutes, { config, db });
  await app.register(jobRoutes, { config, db, jobs });
  await app.register(exclusionRoutes, { config, db });
  await app.register(genderRuleRoutes, { config, db });
  await app.register(slotFinderRoutes, { config, db });
  await app.register(therapistPickerRoutes, { config, db });
  await app.register(coverRoutes, { config, db });
  await app.register(clientAvailabilityRoutes, { config, db });
  await app.register(scheduleProposalRoutes, { config, db });
  await app.register(notesRoutes, { config, db });
  await app.register(aiChatRoutes, { config, db, ai: ai !== undefined ? ai : createAi(config) });
  await app.register(connectorRoutes, { config, db });
  await app.register(chatRoutes, { config, db, push: push !== undefined ? push : createPushSender(config) });
  const inviteMailer = mailer !== undefined ? mailer : createMailer(config);
  await app.register(accessRoutes, { config, db, mailer: inviteMailer });
  await app.register(userRoutes, { config, db, mailer: inviteMailer });

  return app;
}
