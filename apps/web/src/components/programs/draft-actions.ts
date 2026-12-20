import {
  PROGRAM_DAY_STAFF_MAX,
  type NamedOption,
  type ProgramBilling,
  type ProgramDetail,
} from '@vitalhis/shared';
import { isClientBookedOnDay, type DraftDay, type ProgramDraft } from './draft';

/** Pure draft update helpers for the program planner page. */

export function addDaysToDraft(
  prev: ProgramDraft,
  added: { date: string; start: string; minutes: number }[],
  nextKey: () => string,
): ProgramDraft {
  const existing = new Set(prev.days.map((d) => d.date));
  const allDayClientIds = prev.clients
    .filter((c) => prev.days.every((d) => d.clients.some((dc) => dc.clientId === c.clientId)))
    .map((c) => c.clientId);
  const newDays: DraftDay[] = added
    .filter((a) => !existing.has(a.date))
    .map((a) => ({
      key: nextKey(),
      date: a.date,
      start: a.start,
      minutes: a.minutes,
      label: '',
      staffIds: [],
      clients: allDayClientIds.map((clientId) => ({ clientId, staffId: null, serviceId: null })),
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

export function addClientsToDraft(prev: ProgramDraft, added: NamedOption[]): ProgramDraft {
  const existing = new Set(prev.clients.map((c) => c.clientId));
  const fresh = added.filter((c) => !existing.has(c.id));
  if (!fresh.length) return prev;
  return {
    ...prev,
    clients: [...prev.clients, ...fresh.map((c) => ({ clientId: c.id, name: c.name, billing: null }))],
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

export function setClientBillingInDraft(prev: ProgramDraft, clientId: string, billing: ProgramBilling): ProgramDraft {
  return {
    ...prev,
    clients: prev.clients.map((c) => (c.clientId === clientId ? { ...c, billing } : c)),
  };
}

export function toggleClientDayInDraft(prev: ProgramDraft, clientId: string, dayKey: string, ticked: boolean): ProgramDraft {
  return {
    ...prev,
    days: prev.days.map((d) => {
      if (d.key !== dayKey) return d;
      const has = d.clients.some((c) => c.clientId === clientId);
      if (ticked && !has) return { ...d, clients: [...d.clients, { clientId, staffId: null, serviceId: null }] };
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
      if (tickAll) return has ? d : { ...d, clients: [...d.clients, { clientId, staffId: null, serviceId: null }] };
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
