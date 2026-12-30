import { z } from 'zod';

/**
 * Minimal Clockify API client: workspace names, the detailed report, and
 * reading/updating single time entries for edits made in the app.
 * The API key never leaves the server. Errors carry only a status code and a
 * fixed message, never response bodies (which could contain PHI).
 */

/** One time entry as the detailed report returns it. Unknown fields are kept. */
export const reportEntrySchema = z.looseObject({
  _id: z.string().optional(),
  id: z.string().optional(),
  description: z.string().nullish(),
  userId: z.string().nullish(),
  userName: z.string().nullish(),
  projectId: z.string().nullish(),
  projectName: z.string().nullish(),
  clientId: z.string().nullish(),
  clientName: z.string().nullish(),
  taskId: z.string().nullish(),
  taskName: z.string().nullish(),
  billable: z.boolean().nullish(),
  timeInterval: z.looseObject({
    start: z.string(),
    end: z.string().nullish(),
    duration: z.number().nullish(),
  }),
  /** Cents per hour. */
  rate: z.number().nullish(),
  /** Cents. */
  amount: z.number().nullish(),
  currency: z.string().nullish(),
  hourlyRate: z.looseObject({ amount: z.number().nullish(), currency: z.string().nullish() }).nullish(),
  tags: z.array(z.looseObject({ name: z.string() })).nullish(),
});
export type ReportEntry = z.infer<typeof reportEntrySchema>;

/** One time entry as the core API returns it (GET /time-entries/{id}). */
export const apiEntrySchema = z.looseObject({
  id: z.string(),
  description: z.string().nullish(),
  projectId: z.string().nullish(),
  taskId: z.string().nullish(),
  billable: z.boolean().nullish(),
  tagIds: z.array(z.string()).nullish(),
  isLocked: z.boolean().nullish(),
  timeInterval: z.looseObject({ start: z.string(), end: z.string().nullish() }),
  customFieldValues: z.array(z.looseObject({ customFieldId: z.string(), value: z.unknown() })).nullish(),
});
export type ApiEntry = z.infer<typeof apiEntrySchema>;

/** Body of PUT /time-entries/{id}. Clockify replaces the entry, so every field must be sent. */
export interface EntryUpdate {
  start: string;
  end: string;
  billable: boolean;
  description: string;
  projectId: string | null;
  taskId: string | null;
  tagIds: string[];
  customFields: { customFieldId: string; value: unknown }[];
}

const named = z.array(z.looseObject({ id: z.string(), name: z.string(), status: z.string().nullish(), archived: z.boolean().nullish() }));

const projectsWithTasks = z.array(
  z.looseObject({
    id: z.string(),
    name: z.string(),
    archived: z.boolean().nullish(),
    template: z.boolean().nullish(),
    tasks: z
      .array(
        z.looseObject({
          name: z.string(),
          status: z.string().nullish(),
          hourlyRate: z.looseObject({ amount: z.number().nullish(), currency: z.string().nullish() }).nullish(),
        }),
      )
      .nullish(),
  }),
);

/** A project (= client, or a price group's template) with its tasks (= services), for the sync. */
export interface ProjectForSync {
  id: string;
  name: string;
  archived: boolean;
  /** Marked as a template in Clockify, so new projects can be made from it. */
  template?: boolean;
  /** rateCents: the task's own hourly rate in Clockify, null when it has none. */
  tasks: { name: string; active: boolean; rateCents: number | null; currency: string | null }[];
}

const projectSchema = z.looseObject({ id: z.string(), name: z.string(), color: z.string().nullish(), template: z.boolean().nullish(), archived: z.boolean().nullish() });

const reportResponseSchema = z.looseObject({ timeentries: z.array(z.unknown()).default([]) });
const workspaceSchema = z.looseObject({ id: z.string(), name: z.string() });

export class ClockifyError extends Error {
  constructor(
    message: string,
    public readonly status: number | null,
    /**
     * plan_date_range: the plan doesn't allow the date range (e.g. future dates).
     * unknown_outcome: a create got no answer, so it may or may not have been saved.
     * name_taken: a project with this name exists already.
     */
    public readonly code: 'plan_date_range' | 'unknown_outcome' | 'name_taken' | null = null,
  ) {
    super(message);
  }
}

export interface ClockifyClient {
  listWorkspaces(): Promise<{ id: string; name: string }[]>;
  /** Time-entry custom fields of a workspace (names, ids, and dropdown choices). */
  listCustomFields(workspaceId: string): Promise<{ id: string; name: string; type: string; status: string; allowedValues: string[]; defaultValue: string | null }[]>;
  /** All entries whose start falls in [start, end), across every page. */
  detailedReport(workspaceId: string, start: Date, end: Date): Promise<unknown[]>;
  getEntry(workspaceId: string, entryId: string): Promise<ApiEntry>;
  updateEntry(workspaceId: string, entryId: string, update: EntryUpdate): Promise<void>;
  /**
   * Adds a time entry for a workspace member (the API key's owner must be a workspace admin).
   * Never retried after a network error or server failure, so it can't book twice: those throw
   * ClockifyError with code unknown_outcome.
   */
  createEntry(workspaceId: string, userId: string, entry: EntryUpdate): Promise<ApiEntry>;
  /** Active projects (= clients) and tags; active tasks (= services) of one project. */
  listProjects(workspaceId: string): Promise<{ id: string; name: string }[]>;
  listTasks(workspaceId: string, projectId: string): Promise<{ id: string; name: string }[]>;
  listTags(workspaceId: string): Promise<{ id: string; name: string }[]>;
  /** Permanently deletes a time entry in Clockify. */
  deleteEntry(workspaceId: string, entryId: string): Promise<void>;
  /** Every project, archived included, with its tasks: one paged call (tasks come embedded). */
  listProjectsForSync(workspaceId: string): Promise<ProjectForSync[]>;
  /**
   * Makes a project (= client) from a template: Clockify copies its tasks, rates, team and custom
   * fields, and we keep its colour. Never retried without an answer, like createEntry.
   */
  createProjectFromTemplate(workspaceId: string, name: string, templateProjectId: string): Promise<{ id: string }>;
}

export const REPORT_PAGE_SIZE = 1000; // Clockify's maximum
const LIST_PAGE_SIZE = 500;
const MAX_ATTEMPTS = 5;
const TIMEOUT_MS = 30_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const UNKNOWN_OUTCOME = 'Clockify didn’t confirm this session. Check it after the next sync before booking it again.';
const UNKNOWN_PROJECT = 'Clockify didn’t confirm this client. Look for them on Clients after the next sync before adding them again.';

function describeStatus(status: number): string {
  if (status === 401 || status === 403) return 'Clockify rejected the API key. Check CLOCKIFY_API_KEY.';
  if (status === 404) return 'Clockify workspace not found. Check CLOCKIFY_WORKSPACE_IDS.';
  if (status === 429) return 'Clockify rate limit reached. The next sync will retry.';
  if (status >= 500) return 'Clockify is having problems. The next sync will retry.';
  return `Clockify returned an unexpected response (HTTP ${status}).`;
}

export function createClockifyClient(opts: {
  apiKey: string;
  apiUrl: string;
  reportsUrl: string;
  fetch?: typeof fetch;
}): ClockifyClient {
  const doFetch = opts.fetch ?? fetch;

  async function request(
    url: string,
    init: {
      method: 'GET' | 'POST' | 'PUT' | 'DELETE';
      body?: unknown;
      messages?: Partial<Record<number, string>>;
      /** false: only a rate limit (not processed) is retried; no answer or a 5xx is unknown_outcome. */
      idempotent?: boolean;
      /** What to say for unknown_outcome; about a session unless given. */
      unknownMessage?: string;
    },
  ): Promise<unknown> {
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(url, {
          method: init.method,
          headers: { 'x-api-key': opts.apiKey, 'content-type': 'application/json', accept: 'application/json' },
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        if (init.idempotent === false) throw new ClockifyError(init.unknownMessage ?? UNKNOWN_OUTCOME, null, 'unknown_outcome');
        if (attempt < MAX_ATTEMPTS) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        throw new ClockifyError(init.method === 'PUT' || init.method === 'DELETE' ? "Couldn't reach Clockify. Nothing was changed; try again." : "Couldn't reach Clockify. The next sync will retry.", null);
      }
      if (res.ok) return res.status === 204 ? null : res.json();
      if (init.idempotent === false && res.status >= 500) throw new ClockifyError(init.unknownMessage ?? UNKNOWN_OUTCOME, res.status, 'unknown_outcome');
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < MAX_ATTEMPTS) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** attempt);
        continue;
      }
      if (res.status === 400) {
        // Read the body only to classify the error; it is never shown or logged.
        const text = await res.text().catch(() => '');
        if (/subscription plan/i.test(text) && /date range/i.test(text)) {
          throw new ClockifyError("Clockify's plan for this workspace doesn't allow this date range.", 400, 'plan_date_range');
        }
        if (/already exists/i.test(text)) throw new ClockifyError('Clockify already has a project with this name.', 400, 'name_taken');
      }
      throw new ClockifyError(init.messages?.[res.status] ?? describeStatus(res.status), res.status);
    }
  }

  const ws = (id: string) => `${opts.apiUrl}/workspaces/${encodeURIComponent(id)}`;
  const ENTRY_MESSAGES = {
    400: 'Clockify refused the change. Check the times and choices, then try again.',
    403: 'Clockify refused the change: the entry may be locked or approved.',
    404: 'This session no longer exists in Clockify.',
  };

  async function listAll(url: string) {
    const out: { id: string; name: string }[] = [];
    for (let page = 1; ; page++) {
      const sep = url.includes('?') ? '&' : '?';
      const items = named.parse(await request(`${url}${sep}page=${page}&page-size=${LIST_PAGE_SIZE}`, { method: 'GET' }));
      for (const i of items) if (!i.archived && (!i.status || i.status === 'ACTIVE')) out.push({ id: i.id, name: i.name });
      if (items.length < LIST_PAGE_SIZE) return out.sort((a, b) => a.name.localeCompare(b.name));
    }
  }

  return {
    async deleteEntry(workspaceId, entryId) {
      await request(`${ws(workspaceId)}/time-entries/${encodeURIComponent(entryId)}`, { method: 'DELETE', messages: ENTRY_MESSAGES });
    },
    async getEntry(workspaceId, entryId) {
      // Clockify answers 400 (not 404) for an entry that has been deleted.
      const body = await request(`${ws(workspaceId)}/time-entries/${encodeURIComponent(entryId)}`, { method: 'GET', messages: ENTRY_MESSAGES }).catch((err) => {
        throw err instanceof ClockifyError && err.status === 400 ? new ClockifyError(ENTRY_MESSAGES[404], 404) : err;
      });
      const parsed = apiEntrySchema.safeParse(body);
      if (!parsed.success) throw new ClockifyError('Clockify returned the session in an unexpected format.', null);
      return parsed.data;
    },

    async createEntry(workspaceId, userId, entry) {
      const body = await request(`${ws(workspaceId)}/user/${encodeURIComponent(userId)}/time-entries`, {
        method: 'POST',
        body: { ...entry, type: 'REGULAR' },
        idempotent: false,
        messages: {
          400: 'Clockify refused this session. Check the time, client and service, then try again.',
          403: 'Clockify refused this session: the period may be locked, or the clinic’s API key can’t add time for other people.',
          404: 'This therapist or client isn’t in Clockify any more.',
        },
      });
      const parsed = apiEntrySchema.safeParse(body);
      // Saved, but we can't tell which entry it is: the next sync will bring it in.
      if (!parsed.success) throw new ClockifyError(UNKNOWN_OUTCOME, null, 'unknown_outcome');
      return parsed.data;
    },

    async updateEntry(workspaceId, entryId, update) {
      await request(`${ws(workspaceId)}/time-entries/${encodeURIComponent(entryId)}`, { method: 'PUT', body: update, messages: ENTRY_MESSAGES });
    },

    listProjects: (workspaceId) => listAll(`${ws(workspaceId)}/projects?archived=false`),
    async listProjectsForSync(workspaceId) {
      const out: ProjectForSync[] = [];
      for (let page = 1; ; page++) {
        const body = await request(`${ws(workspaceId)}/projects?hydrated=true&page=${page}&page-size=${LIST_PAGE_SIZE}`, { method: 'GET' });
        const parsed = projectsWithTasks.safeParse(body);
        if (!parsed.success) throw new ClockifyError('Clockify returned projects in an unexpected format.', null);
        for (const p of parsed.data) {
          out.push({
            id: p.id,
            name: p.name,
            archived: !!p.archived,
            template: !!p.template,
            tasks: (p.tasks ?? []).map((t) => ({
              name: t.name,
              active: !t.status || t.status === 'ACTIVE',
              rateCents: t.hourlyRate?.amount ?? null,
              currency: t.hourlyRate?.currency ?? null,
            })),
          });
        }
        if (parsed.data.length < LIST_PAGE_SIZE) return out;
      }
    },
    async createProjectFromTemplate(workspaceId, name, templateProjectId) {
      const gone = 'This template isn’t in Clockify any more. Pick another one.';
      const template = projectSchema.safeParse(
        await request(`${ws(workspaceId)}/projects/${encodeURIComponent(templateProjectId)}`, { method: 'GET', messages: { 400: gone, 404: gone } }),
      );
      if (!template.success) throw new ClockifyError('Clockify returned the template in an unexpected format.', null);
      if (!template.data.template || template.data.archived) throw new ClockifyError('This project is no longer a template in Clockify. Pick another one.', null);
      const { color } = template.data;
      const body = await request(`${ws(workspaceId)}/projects/from-template`, {
        method: 'POST',
        // Without a colour Clockify picks one at random.
        body: { name, templateProjectId, ...(color && /^#[0-9a-f]{6}$/i.test(color) ? { color } : {}) },
        idempotent: false,
        unknownMessage: UNKNOWN_PROJECT,
        messages: {
          400: 'Clockify refused this client. Check the name and the template, then try again.',
          403: 'Clockify refused this client: the clinic’s API key can’t add projects.',
          404: gone,
        },
      });
      const parsed = projectSchema.safeParse(body);
      if (!parsed.success) throw new ClockifyError(UNKNOWN_PROJECT, null, 'unknown_outcome');
      return { id: parsed.data.id };
    },
    listTasks: (workspaceId, projectId) => listAll(`${ws(workspaceId)}/projects/${encodeURIComponent(projectId)}/tasks?is-active=true`),
    listTags: (workspaceId) => listAll(`${ws(workspaceId)}/tags?archived=false`),

    async listWorkspaces() {
      const body = await request(`${opts.apiUrl}/workspaces`, { method: 'GET' });
      return z.array(workspaceSchema).parse(body).map((w) => ({ id: w.id, name: w.name }));
    },

    async listCustomFields(workspaceId) {
      const body = await request(`${opts.apiUrl}/workspaces/${encodeURIComponent(workspaceId)}/custom-fields`, { method: 'GET' });
      return z
        .array(
          z.looseObject({
            id: z.string(),
            name: z.string(),
            type: z.string().default(''),
            status: z.string().default(''),
            allowedValues: z.array(z.string()).nullish(),
            workspaceDefaultValue: z.unknown().optional(),
          }),
        )
        .parse(body)
        .map((f) => ({
          id: f.id,
          name: f.name,
          type: f.type,
          status: f.status,
          allowedValues: f.allowedValues ?? [],
          defaultValue: typeof f.workspaceDefaultValue === 'string' && f.workspaceDefaultValue ? f.workspaceDefaultValue : null,
        }));
    },

    async detailedReport(workspaceId, start, end) {
      const out: unknown[] = [];
      for (let page = 1; ; page++) {
        const body = await request(`${opts.reportsUrl}/workspaces/${encodeURIComponent(workspaceId)}/reports/detailed`, {
          method: 'POST',
          body: {
            dateRangeStart: start.toISOString(),
            // Clockify's end bound is inclusive; stay just inside [start, end).
            dateRangeEnd: new Date(end.getTime() - 1).toISOString(),
            exportType: 'JSON',
            amountShown: 'EARNED',
            sortOrder: 'ASCENDING',
            detailedFilter: { page, pageSize: REPORT_PAGE_SIZE, sortColumn: 'DATE' },
          },
        });
        const parsed = reportResponseSchema.safeParse(body);
        if (!parsed.success) throw new ClockifyError('Clockify returned a report in an unexpected format.', null);
        out.push(...parsed.data.timeentries);
        if (parsed.data.timeentries.length < REPORT_PAGE_SIZE) return out;
      }
    },
  };
}
