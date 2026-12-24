import {
  PROGRAM_DAY_STAFF_MAX,
  type NamedOption,
  type ProgramBilling,
  type ProgramDetail,
} from '@vitalhis/shared';
import { isClientBookedOnDay, type DraftClient, type DraftDay, type DraftDayClient, type ProgramDraft } from './draft';

/** Pure draft update helpers for the program planner page. */

/** A client put on a day: empty, or in a weekly group (`leadId`: who leads it) with what they have each week. */
const rowFor = (c: DraftClient | undefined, clientId: string, leadId: string | null): DraftDayClient =>
  leadId !== null && c?.billing === 'session' ? { clientId, staffId: c.staffId ?? leadId, serviceId: c.serviceId } : { clientId, staffId: null, serviceId: null };
const leadOf = (detail: ProgramDetail) => detail.weekly?.lead.staffId ?? null;

export function addDaysToDraft(
  prev: ProgramDraft,
  added: { date: string; start: string; minutes: number }[],
  nextKey: () => string,
  leadId: string | null = null,
): ProgramDraft {
  const existing = new Set(prev.days.map((d) => d.date));
  const allDayClients = prev.clients.filter((c) => !c.leftOn && prev.days.every((d) => d.clients.some((dc) => dc.clientId === c.clientId)));
  const newDays: DraftDay[] = added
    .filter((a) => !existing.has(a.date))
    .map((a) => ({
      key: nextKey(),
      date: a.date,
      start: a.start,
      minutes: a.minutes,
      label: '',
      staffIds: leadId !== null ? [leadId] : [],
      clients: allDayClients.map((c) => rowFor(c, c.clientId, leadId)),
    }));
  return { ...prev, days: [...prev.days, ...newDays].sort((a, b) => a.date.localeCompare(b.date)) };
}

export function copyTherapistsInDraft(
  prev: ProgramDraft,
  sourceKey: string,
  targetKeys: string[],
): ProgramDraft {
  const targetSet = new Set(targetKeys);
  const source = prev.days.find((d) => d.key === sourceKey);
  if (!source) return prev;
  return {
    ...prev,
    days: prev.days.map((d) => {
      if (!targetSet.has(d.key)) return d;
      const merged = [...new Set([...d.staffIds, ...source.staffIds])].slice(0, PROGRAM_DAY_STAFF_MAX);
      return { ...d, staffIds: merged };
    }),
  };
}

/** `staffId`: who a weekly group's regular session clients are booked under to begin with (null: the lead). */
export function addClientsToDraft(prev: ProgramDraft, added: NamedOption[], staffId: string | null = null): ProgramDraft {
  const existing = new Set(prev.clients.map((c) => c.clientId));
  const fresh = added.filter((c) => !existing.has(c.id));
  if (!fresh.length) return prev;
  return {
    ...prev,
    clients: [...prev.clients, ...fresh.map((c) => ({ clientId: c.id, name: c.name, billing: null, staffId, serviceId: null }))],
    // New clients start ticked on all days.
    days: prev.days.map((d) => ({
      ...d,
      clients: [...d.clients, ...fresh.map((c) => ({ clientId: c.id, staffId: null, serviceId: null }))],
    })),
  };
}

export function removeClientFromDraft(prev: ProgramDraft, clientId: string): ProgramDraft {
  return {
    ...prev,
    clients: prev.clients.filter((c) => c.clientId !== clientId),
    days: prev.days.map((d) => ({ ...d, clients: d.clients.filter((c) => c.clientId !== clientId) })),
  };
}

export function setClientBillingInDraft(prev: ProgramDraft, detail: ProgramDetail, clientId: string, billing: ProgramBilling): ProgramDraft {
  const next = { ...prev, clients: prev.clients.map((c) => (c.clientId === clientId ? { ...c, billing } : c)) };
  // In a weekly group a regular session has the same service and therapist on every date.
  return detail.weekly && billing === 'session' ? setClientEachWeekInDraft(next, detail, clientId, {}) : next;
}

/** Changes what a client has every week, on the dates that aren't booked and have what they had before (or nothing). */
export function setClientEachWeekInDraft(prev: ProgramDraft, detail: ProgramDetail, clientId: string, patch: { staffId?: string | null; serviceId?: string | null }): ProgramDraft {
  const leadId = leadOf(detail);
  const before = prev.clients.find((c) => c.clientId === clientId);
  if (!before || leadId === null) return prev;
  const after = { ...before, ...patch };
  const old = rowFor(before, clientId, leadId);
  const next = rowFor(after, clientId, leadId);
  return {
    ...prev,
    clients: prev.clients.map((c) => (c.clientId === clientId ? after : c)),
    days: prev.days.map((d) => {
      if (isClientBookedOnDay(detail, d.id, clientId)) return d;
      return {
        ...d,
        clients: d.clients.map((c) =>
          c.clientId !== clientId
            ? c
            : {
                ...c,
                staffId: c.staffId === null || c.staffId === old.staffId ? next.staffId : c.staffId,
                serviceId: c.serviceId === null || c.serviceId === old.serviceId ? next.serviceId : c.serviceId,
              },
        ),
      };
    }),
  };
}

export function toggleClientDayInDraft(prev: ProgramDraft, detail: ProgramDetail, clientId: string, dayKey: string, ticked: boolean): ProgramDraft {
  return {
    ...prev,
    days: prev.days.map((d) => {
      if (d.key !== dayKey) return d;
      const has = d.clients.some((c) => c.clientId === clientId);
      if (ticked && !has) return { ...d, clients: [...d.clients, rowFor(prev.clients.find((c) => c.clientId === clientId), clientId, leadOf(detail))] };
      if (!ticked && has) return { ...d, clients: d.clients.filter((c) => c.clientId !== clientId) };
      return d;
    }),
  };
}

export function toggleClientAllDaysInDraft(
  prev: ProgramDraft,
  detail: ProgramDetail,
  clientId: string,
  tickAll: boolean,
): ProgramDraft {
  return {
    ...prev,
    days: prev.days.map((d) => {
      const has = d.clients.some((c) => c.clientId === clientId);
      if (tickAll) return has ? d : { ...d, clients: [...d.clients, rowFor(prev.clients.find((c) => c.clientId === clientId), clientId, leadOf(detail))] };
      if (isClientBookedOnDay(detail, d.id, clientId)) return d;
      return has ? { ...d, clients: d.clients.filter((c) => c.clientId !== clientId) } : d;
    }),
  };
}

export function setClientDaySessionInDraft(
  prev: ProgramDraft,
  clientId: string,
  dayKey: string,
  patch: { staffId?: string | null; serviceId?: string | null },
): ProgramDraft {
  return {
    ...prev,
    days: prev.days.map((d) => {
      if (d.key !== dayKey) return d;
      return { ...d, clients: d.clients.map((c) => (c.clientId === clientId ? { ...c, ...patch } : c)) };
    }),
  };
}

export function applyClientSessionAllDaysInDraft(
  prev: ProgramDraft,
  detail: ProgramDetail,
  clientId: string,
  staffId: string | null,
  serviceId: string | null,
): ProgramDraft {
  return {
    ...prev,
    days: prev.days.map((d) => {
      if (isClientBookedOnDay(detail, d.id, clientId)) return d;
      return { ...d, clients: d.clients.map((c) => (c.clientId === clientId ? { ...c, staffId, serviceId } : c)) };
    }),
  };
}
