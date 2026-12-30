import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { canUseGuide, DEFAULT_GRANTS, GUIDES, type Role } from '@vitalhis/shared';

const seen = (role: Role) => GUIDES.filter((g) => canUseGuide(g, DEFAULT_GRANTS[role])).map((g) => g.id);

describe('Knowledge center guides', () => {
  it('gives a therapist only the guides for what they can use', () => {
    expect(seen('staff').sort()).toEqual(['ask-vitalhis', 'calendar-hours', 'filter-calendar', 'menu', 'my-calendar', 'my-notifications', 'phone', 'send-new-hours', 'table-sort-filter', 'team-chat', 'time-off-requests', 'top-bar', 'totals-and-hidden-amounts']);
  });

  it('gives the other roles the guides their access covers', () => {
    expect(seen('owner')).toHaveLength(GUIDES.length);
    const scheduler = seen('scheduler');
    expect(scheduler).toEqual(expect.arrayContaining(['recommend-draft', 'sick-day-cover', 'scheduling-procedures', 'approve-new-hours', 'client-new']));
    for (const id of ['invoices', 'find-settings', 'users', 'amounts-check', 'export-excel', 'therapist-hours']) expect(scheduler).not.toContain(id);
    expect(seen('accountant')).toEqual(expect.arrayContaining(['amounts-check', 'invoices']));
    expect(seen('admin_no_billing')).not.toContain('amounts-check');
  });

  it('has its pictures', () => {
    const missing = GUIDES.flatMap((g) => g.steps.flatMap((s) => (s.shot && !existsSync(path.resolve(import.meta.dirname, '../../web/public/knowledge', s.shot.src)) ? [`${g.id}: ${s.shot.src}`] : [])));
    expect(missing).toEqual([]);
  });
});
