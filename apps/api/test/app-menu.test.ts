import { describe, expect, it } from 'vitest';
import { allowedTo, APP_PAGES, DEFAULT_GRANTS, menuFor, phoneBarFor, PHONE_BAR_PAGES, ROLES, startPage, type Permission, type Role } from '@vitalhis/shared';

const menu = (granted: readonly Permission[]) => menuFor(granted).map((m) => (m.kind === 'page' ? m.page.label : `${m.name}: ${m.pages.map((p) => p.label).join(', ')}`));
const bar = (granted: readonly Permission[]) => phoneBarFor(granted).map((p) => p.short);

describe('the menu', () => {
  it('holds every page the person may open once, and nothing else', () => {
    for (const role of ROLES) {
      const granted = DEFAULT_GRANTS[role];
      const shown = menuFor(granted).flatMap((m) => (m.kind === 'page' ? [m.page.to] : m.pages.map((p) => p.to)));
      expect([...shown].sort(), role).toEqual(APP_PAGES.filter((p) => allowedTo(granted, p.permission)).map((p) => p.to).sort());
    }
  });

  it('groups the pages for an owner', () => {
    expect(menu(DEFAULT_GRANTS.owner)).toEqual([
      'Calendar',
      'Team chat',
      'Sessions: Appointments, Weekly recurring sessions, Programs & events, Cancellations',
      'Planning: Slot Finder, Sick-day cover, Schedule Proposals',
      'Clients',
      'Notes',
      'Team: Staff, Time off',
      'Billing: Invoices, Amounts check',
      'Clinic: Services, Locations',
      'Guides: Scheduling procedures, Knowledge center',
    ]);
  });

  it('shows a therapist a page instead of a group of one', () => {
    expect(menu(DEFAULT_GRANTS.staff)).toEqual(['Calendar', 'Team chat', 'Sessions: Appointments, Weekly recurring sessions, Programs & events', 'Time off', 'Knowledge center']);
  });
});

describe('the bar on a phone', () => {
  it('fits what each role does most', () => {
    const want: Partial<Record<Role, string[]>> = {
      owner: ['Calendar', 'Clients', 'Appointments', 'Chat'],
      admin: ['Calendar', 'Clients', 'Appointments', 'Chat'],
      admin_no_billing: ['Calendar', 'Clients', 'Appointments', 'Chat'],
      scheduler: ['Calendar', 'Clients', 'Appointments', 'Chat'],
      accountant: ['Calendar', 'Clients', 'Invoices', 'Chat'],
      staff: ['Calendar', 'Time off', 'Appointments', 'Chat'],
    };
    for (const [role, pages] of Object.entries(want)) expect(bar(DEFAULT_GRANTS[role as Role]), role).toEqual(pages);
  });

  it('follows the access, not the role: a page taken away gives its place to the next one', () => {
    const without = (...gone: Permission[]) => DEFAULT_GRANTS.scheduler.filter((p) => !gone.includes(p));
    expect(bar(without('chat.use'))).toEqual(['Calendar', 'Clients', 'Appointments', 'Recurring']);
    expect(bar(without('appointments.read'))).not.toContain('Calendar');
    expect(bar(['knowledge.read'])).toEqual(['Guides']);
    for (const role of ROLES) expect(phoneBarFor(DEFAULT_GRANTS[role]).length).toBeLessThanOrEqual(PHONE_BAR_PAGES);
  });
});

describe('the page after signing in', () => {
  it('is the calendar for every role people have', () => {
    for (const role of ROLES) expect(startPage(DEFAULT_GRANTS[role]), role).toBe('/calendar');
  });

  it('is the first page they may open when they have no calendar', () => {
    expect(startPage(['invoices.read', 'billing.read'])).toBe('/invoices');
    expect(startPage(['knowledge.read'])).toBe('/knowledge');
    expect(startPage([])).toBe('/notifications/settings');
  });
});
