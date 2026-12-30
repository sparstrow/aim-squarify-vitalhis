import { randomUUID } from 'node:crypto';
import type { ApiEntry, ClockifyClient, EntryUpdate, ProjectForSync } from '../clockify/client.ts';
import type { Db } from '../db/pool.ts';
import { DEMO_WORKSPACE } from './env.ts';

/**
 * Stands in for Clockify in the demo: projects are the demo clients, tasks their services, and
 * sessions live only in the demo database. Nothing leaves this computer.
 */
export function demoClockify(db: Db): ClockifyClient {
  // Like Clockify's own, ids are letters and numbers only: booking and room checks refuse dashes.
  const taskId = (serviceId: string) => `demotask${serviceId.replaceAll('-', '')}`;
  const feeTasks = [
    { id: 'demofeetaskabaclinic', name: 'Cancellation Fee - ABA Clinic' },
    { id: 'demofeetaskabainhome', name: 'Cancellation Fee - ABA In home' },
    { id: 'demofeetaskabaonline', name: 'Cancellation Fee - ABA Online' },
    { id: 'demofeetasksupervision', name: 'Cancellation Fee - Supervision' },
    { id: 'demofeetaskot', name: 'Cancellation Fee - OT' },
    { id: 'demofeetaskslp', name: 'Cancellation Fee - SLP' },
  ];
  const tags = ['Cancellation - 24hr Notice (Non-Billable)', 'Coverage', 'Time Change', 'Holiday camp', 'Weekly group', 'Holiday'].map((name, i) => ({ id: `demotag${i + 1}`, name }));
  const toApi = (raw: Record<string, any>, id: string): ApiEntry => ({
    id,
    description: raw.description ?? '',
    projectId: raw.projectId ?? null,
    taskId: raw.taskId ?? null,
    billable: raw.billable ?? true,
    tagIds: (raw.tags ?? []).map((t: { name: string }) => tags.find((x) => x.name === t.name)?.id).filter(Boolean),
    isLocked: false,
    timeInterval: { start: raw.timeInterval.start, end: raw.timeInterval.end },
    customFieldValues: (raw.customFields ?? []).map((f: { customFieldId: string; value: unknown }) => ({ customFieldId: f.customFieldId, value: f.value })),
  });
  return {
    async listWorkspaces() {
      return [{ id: DEMO_WORKSPACE, name: 'Demo Clinic' }];
    },
    async listCustomFields() {
      return [
        { id: 'demo-location-field', name: 'Location', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: [], defaultValue: null },
        { id: 'demo-room-field', name: 'Room no.', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: [], defaultValue: null },
        {
          id: 'demo-status-field',
          name: 'Session Status',
          type: 'DROPDOWN_SINGLE',
          status: 'VISIBLE',
          allowedValues: [
            'Completed',
            'No Show',
            'Cancellation - More than 24hr Notice (Non-Billable)',
            'Cancellation - Less than 24hr Notice (Billable)',
            'Free Emergency Cancellation',
            'Holiday',
            'Therapist Cancellation',
            'Therapist time off',
            'To Be Confirmed',
          ],
          defaultValue: 'Completed',
        },
        { id: 'demo-type-field', name: 'Session Type', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: ['Standing', 'One-time', 'Coverage'], defaultValue: null },
      ];
    },
    async detailedReport(_ws, start, end) {
      const { rows } = await db.query<{ raw: unknown }>(`SELECT raw FROM clockify_time_entries WHERE start_at >= $1 AND start_at < $2 AND deleted_in_source_at IS NULL`, [start, end]);
      return rows.map((r) => r.raw);
    },
    async getEntry(_ws, entryId) {
      const { rows } = await db.query<{ raw: Record<string, any> }>(`SELECT raw FROM clockify_time_entries WHERE clockify_id = $1`, [entryId]);
      if (!rows[0]) throw new Error('Not found');
      return toApi(rows[0].raw, entryId);
    },
    async updateEntry() {},
    async createEntry(_ws, _userId, e: EntryUpdate) {
      return {
        id: `demoentry${randomUUID().replaceAll('-', '')}`,
        description: e.description,
        projectId: e.projectId,
        taskId: e.taskId,
        billable: e.billable,
        tagIds: e.tagIds,
        isLocked: false,
        timeInterval: { start: e.start, end: e.end },
        customFieldValues: e.customFields,
      };
    },
    async listProjects() {
      const { rows } = await db.query<{ id: string; name: string }>(`SELECT clockify_project_id AS id, name FROM clients WHERE NOT archived AND deleted_at IS NULL ORDER BY lower(name)`);
      return rows;
    },
    async listTasks(_ws, projectId) {
      const { rows } = await db.query<{ id: string; name: string }>(
        `SELECT s.id, s.name FROM clients c JOIN client_services cs ON cs.client_id = c.id AND cs.deleted_at IS NULL JOIN services s ON s.id = cs.service_id
          WHERE c.clockify_project_id = $1 ORDER BY s.name`,
        [projectId],
      );
      const list = rows.map((r) => ({ id: taskId(r.id), name: r.name }));
      const have = new Set(list.map((t) => t.name.trim().toLowerCase()));
      for (const fee of feeTasks) {
        if (!have.has(fee.name.toLowerCase())) list.push(fee);
      }
      return list.sort((a, b) => a.name.localeCompare(b.name));
    },
    async listTags() {
      return tags;
    },
    async deleteEntry() {},
    async createProjectFromTemplate() {
      return { id: `demoproject${randomUUID().replaceAll('-', '')}` };
    },
    async listProjectsForSync(): Promise<ProjectForSync[]> {
      return [];
    },
  };
}
