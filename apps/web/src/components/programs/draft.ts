import {
  PROGRAM_MINUTES_MAX,
  PROGRAM_MINUTES_MIN,
  isProgramWarningNote,
  type ProgramBilling,
  type ProgramBookedState,
  type ProgramDetail,
  type ProgramPatch,
  type ProgramPlanInput,
} from '@vitalhis/shared';
import { toInputDate } from '@/lib/date-ranges';
import { clockLabel } from '@/lib/format';

// ─── Local draft shape ───

export interface DraftDetails {
  name: string;
  clientId: string | null;
  serviceId: string | null;
  tagId: string | null;
  tagName: string | null;
  location: string | null;
  room: string | null;
}

export interface DraftClient {
  clientId: string;
  name: string;
  billing: ProgramBilling | null;
  /** Weekly groups, regular session: what each new date starts with (no staffId: the lead). */
  staffId: string | null;
  serviceId: string | null;
  serviceName?: string | null;
  /** Weekly groups: not in the group from this date on. */
  leftOn?: string | null;
}

export interface DraftDayClient {
  clientId: string;
  staffId: string | null;
  serviceId: string | null;
}

export interface DraftDay {
  /** Present for days already saved on the server; omitted for newly added days. */
  id?: string;
  /** Stable React key across edits (server id or temp key). */
  key: string;
  date: string;
  start: string;
  minutes: number;
  label: string;
  staffIds: string[];
  clients: DraftDayClient[];
}

export interface ProgramDraft {
  details: DraftDetails;
  clients: DraftClient[];
  days: DraftDay[];
}

// ─── Date & time helpers ───

const dayWithWeekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const shortDayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const rangeDateFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const rangeShortFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

export const formatProgramDate = (iso: string) => dayWithWeekdayFmt.format(new Date(`${iso}T00:00:00`));
export const formatShortDay = (iso: string) => shortDayFmt.format(new Date(`${iso}T00:00:00`));

export function formatDateRange(firstDate: string | null, lastDate: string | null): string {
  if (!firstDate) return 'No days yet';
  const a = new Date(`${firstDate}T00:00:00`);
  if (!lastDate || firstDate === lastDate) return rangeDateFmt.format(a);
  const b = new Date(`${lastDate}T00:00:00`);
  if (a.getFullYear() === b.getFullYear()) return `${rangeShortFmt.format(a)} – ${rangeDateFmt.format(b)}`;
  return `${rangeDateFmt.format(a)} – ${rangeDateFmt.format(b)}`;
}

export function hhmmToMinutes(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function minutesToHhmm(total: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function endHhmmOf(start: string, minutes: number): string {
  const s = hhmmToMinutes(start);
  if (s === null) return '';
  if (s + minutes === 24 * 60) return '23:59';
  return minutesToHhmm(s + minutes);
}

/** Minutes between start and end (same day), or null if invalid / out of allowed range. */
export function minutesBetween(start: string, end: string): number | null {
  const s = hhmmToMinutes(start);
  const e = hhmmToMinutes(end);
  if (s === null || e === null) return null;
  const diff = e - s;
  if (diff < PROGRAM_MINUTES_MIN || diff > PROGRAM_MINUTES_MAX) return null;
  if (s + diff > 24 * 60) return null;
  return diff;
}

export function formatDayTimeRange(start: string, minutes: number): string {
  const s = hhmmToMinutes(start);
  if (s === null) return start;
  const endMin = s + minutes;
  const endStr = endMin >= 24 * 60 ? '12:00 AM' : clockLabel(minutesToHhmm(endMin));
  return `${clockLabel(start)} – ${endStr}`;
}

export function formatMinutesShort(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function formatBillableHours(totalMinutes: number): string {
  const h = totalMinutes / 60;
  return h.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export const BOOKED_STATUS_META: Record<ProgramBookedState, { label: string; className: string }> = {
  none: { label: 'Not booked', className: 'text-muted-foreground' },
  some: { label: 'Partly booked', className: 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400' },
  all: { label: 'Booked', className: 'border-emerald-600/50 bg-emerald-600/10 text-emerald-700 dark:text-emerald-400' },
};

// ─── Detail <-> Draft conversions ───

export function detailToDraft(detail: ProgramDetail): ProgramDraft {
  return {
    details: {
      name: detail.name,
      clientId: detail.project?.clientId ?? null,
      serviceId: detail.service?.id ?? null,
      tagId: detail.tag?.id || null,
      tagName: detail.tag?.name || null,
      location: detail.location ?? null,
      room: detail.room ?? null,
    },
    clients: detail.clients.map((c) => ({
      clientId: c.clientId,
      name: c.name,
      billing: c.billing ?? null,
      staffId: c.staffId ?? null,
      serviceId: c.serviceId ?? null,
      serviceName: c.serviceName ?? null,
      leftOn: c.leftOn ?? null,
    })),
    days: detail.days.map((d) => ({
      id: d.id,
      key: d.id,
      date: d.date,
      start: d.start,
      minutes: d.minutes,
      label: d.label ?? '',
      staffIds: d.staff.map((s) => s.staffId),
      clients: d.clients.map((c) => ({
        clientId: c.clientId,
        staffId: c.staffId ?? null,
        serviceId: c.serviceId ?? null,
      })),
    })),
  };
}

const normOpt = (s: string | null | undefined) => {
  const t = (s ?? '').trim();
  return t ? t : null;
};

export function isDetailsDirty(draft: ProgramDraft, detail: ProgramDetail): boolean {
  const d = draft.details;
  return (
    d.name.trim() !== detail.name.trim() ||
    d.clientId !== (detail.project?.clientId ?? null) ||
    d.serviceId !== (detail.service?.id ?? null) ||
    normOpt(d.tagId) !== normOpt(detail.tag?.id) ||
    normOpt(d.tagName) !== normOpt(detail.tag?.name) ||
    normOpt(d.location) !== normOpt(detail.location) ||
    normOpt(d.room) !== normOpt(detail.room)
  );
}

export function draftToPatch(draft: ProgramDraft, detail: ProgramDetail): ProgramPatch {
  const d = draft.details;
  const patch: ProgramPatch = {};
  if (d.name.trim() !== detail.name.trim()) patch.name = d.name.trim();
  if (d.clientId !== (detail.project?.clientId ?? null)) patch.clientId = d.clientId;
  if (d.serviceId !== (detail.service?.id ?? null)) patch.serviceId = d.serviceId;
  if (normOpt(d.tagId) !== normOpt(detail.tag?.id) || normOpt(d.tagName) !== normOpt(detail.tag?.name)) {
    patch.tagId = normOpt(d.tagId);
    patch.tagName = normOpt(d.tagName);
  }
  if (normOpt(d.location) !== normOpt(detail.location)) patch.location = normOpt(d.location);
  if (normOpt(d.room) !== normOpt(detail.room)) patch.room = normOpt(d.room);
  return patch;
}

/** What a client is saved with: billing, and in a weekly group what each new date of a regular session starts with. */
const planClient = (c: DraftClient, hasBilling: boolean, weekly: boolean) =>
  !hasBilling
    ? { clientId: c.clientId }
    : { clientId: c.clientId, billing: c.billing, ...(weekly && c.billing === 'session' ? { staffId: c.staffId, serviceId: c.serviceId } : {}) };

function canonicalPlan(draft: ProgramDraft, hasBilling: boolean, weekly: boolean) {
  const billingByClient = new Map(draft.clients.map((c) => [c.clientId, c.billing]));
  return {
    clients: [...draft.clients]
      .sort((a, b) => a.clientId.localeCompare(b.clientId))
      .map((c) => planClient(c, hasBilling, weekly)),
    days: [...draft.days]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({
        id: d.id ?? null,
        date: d.date,
        start: d.start,
        minutes: d.minutes,
        label: normOpt(d.label),
        staffIds: [...d.staffIds].sort(),
        clients: [...d.clients]
          .sort((a, b) => a.clientId.localeCompare(b.clientId))
          .map((c) => {
            if (!hasBilling) return { clientId: c.clientId };
            const isSession = billingByClient.get(c.clientId) === 'session';
            return {
              clientId: c.clientId,
              staffId: isSession ? c.staffId : null,
              serviceId: isSession ? c.serviceId : null,
            };
          }),
      })),
  };
}

export function isPlanDirty(draft: ProgramDraft, detail: ProgramDetail, hasBilling: boolean): boolean {
  const base = detailToDraft(detail);
  return JSON.stringify(canonicalPlan(draft, hasBilling, !!detail.weekly)) !== JSON.stringify(canonicalPlan(base, hasBilling, !!detail.weekly));
}

export function isDraftDirty(draft: ProgramDraft, detail: ProgramDetail, hasBilling: boolean): boolean {
  return isDetailsDirty(draft, detail) || isPlanDirty(draft, detail, hasBilling);
}

export function draftToPlanInput(draft: ProgramDraft, { version, weekly }: Pick<ProgramDetail, 'version' | 'weekly'>, hasBilling: boolean): ProgramPlanInput {
  const billingByClient = new Map(draft.clients.map((c) => [c.clientId, c.billing]));
  return {
    version,
    ...(weekly ? { daysFrom: weekly.daysFrom } : {}),
    clients: draft.clients.map((c) => planClient(c, hasBilling, !!weekly)),
    days: [...draft.days]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({
        ...(d.id ? { id: d.id } : {}),
        date: d.date,
        start: d.start,
        minutes: d.minutes,
        label: normOpt(d.label),
        staffIds: d.staffIds,
        clients: d.clients.map((c) => {
          if (!hasBilling) return { clientId: c.clientId };
          const isSession = billingByClient.get(c.clientId) === 'session';
          return {
            clientId: c.clientId,
            staffId: isSession ? c.staffId : null,
            serviceId: isSession ? c.serviceId : null,
          };
        }),
      })),
  };
}

// ─── Booking / locking helpers ───

/** The days that lock a program's details: a weekly group's earlier dates keep the details they had. */
const lockingDays = (detail: ProgramDetail) => (detail.weekly ? detail.days.filter((d) => d.date >= toInputDate(new Date())) : detail.days);
export const hasAnyBookedStaff = (detail: ProgramDetail) => lockingDays(detail).some((d) => d.staff.some((s) => s.booked));
export const hasAnyBookedClient = (detail: ProgramDetail) => lockingDays(detail).some((d) => d.clients.some((c) => c.booked));
export const hasAnyBookedRow = (detail: ProgramDetail) => hasAnyBookedStaff(detail) || hasAnyBookedClient(detail);

export function isDayBooked(detail: ProgramDetail, dayId: string | undefined): boolean {
  if (!dayId) return false;
  const day = detail.days.find((d) => d.id === dayId);
  if (!day) return false;
  return day.staff.some((s) => s.booked) || day.clients.some((c) => c.booked);
}

export function isStaffBookedOnDay(detail: ProgramDetail, dayId: string | undefined, staffId: string): boolean {
  if (!dayId) return false;
  const day = detail.days.find((d) => d.id === dayId);
  return day?.staff.some((s) => s.staffId === staffId && s.booked) ?? false;
}

export function isClientBookedOnDay(detail: ProgramDetail, dayId: string | undefined, clientId: string): boolean {
  if (!dayId) return false;
  const day = detail.days.find((d) => d.id === dayId);
  return day?.clients.some((c) => c.clientId === clientId && c.booked) ?? false;
}

export function isClientBookedAnywhere(detail: ProgramDetail, clientId: string): boolean {
  return detail.days.some((d) => d.clients.some((c) => c.clientId === clientId && c.booked));
}

export interface BookingPreview {
  unbookedStaffCount: number;
  alreadyBookedStaffCount: number;
  prepaidClientCount: number;
  unbookedSessions: {
    dayId: string;
    date: string;
    start: string;
    minutes: number;
    clientId: string;
    clientName: string;
    staffName: string;
    serviceName: string;
    hasWarning: boolean;
  }[];
  totalSessionMinutes: number;
  warningRowCount: number;
}

export function computeBookingPreview(detail: ProgramDetail, staffNameById: ReadonlyMap<string, string>): BookingPreview {
  const billingByClient = new Map(detail.clients.map((c) => [c.clientId, c.billing ?? null]));
  let unbookedStaffCount = 0;
  let alreadyBookedStaffCount = 0;
  let warningRowCount = 0;
  const unbookedSessions: BookingPreview['unbookedSessions'] = [];

  for (const day of detail.days) {
    for (const s of day.staff) {
      if (s.booked) {
        alreadyBookedStaffCount++;
      } else {
        unbookedStaffCount++;
        if ((s.warnings ?? []).some((w) => !isProgramWarningNote(w))) warningRowCount++;
      }
    }
    for (const c of day.clients) {
      const billing = billingByClient.get(c.clientId);
      const hasWarning = (c.warnings ?? []).some((w) => !isProgramWarningNote(w)) || Boolean(c.notBillable);
      if (billing !== 'session') {
        if (hasWarning) warningRowCount++;
        continue;
      }
      if (c.booked) continue;
      if (hasWarning) warningRowCount++;
      unbookedSessions.push({
        dayId: day.id,
        date: day.date,
        start: day.start,
        minutes: day.minutes,
        clientId: c.clientId,
        clientName: c.name,
        staffName: (c.staffId ? staffNameById.get(c.staffId) : null) ?? '—',
        serviceName: c.serviceName ?? '—',
        hasWarning,
      });
    }
  }

  return {
    unbookedStaffCount,
    alreadyBookedStaffCount,
    prepaidClientCount: detail.clients.filter((c) => c.billing === 'prepaid').length,
    unbookedSessions,
    totalSessionMinutes: unbookedSessions.reduce((sum, s) => sum + s.minutes, 0),
    warningRowCount,
  };
}

/** Reason "Book in Clockify" is disabled, or null when ready to book. */
export function bookingBlockerReason(detail: ProgramDetail, dirty: boolean): string | null {
  if (dirty) return 'Save your changes before booking.';
  if (detail.days.length === 0) return 'Add at least one day before booking.';
  if (detail.clients.some((c) => !c.billing)) return 'Choose Prepaid or Regular session for every client before booking.';

  const anyStaff = detail.days.some((d) => d.staff.length > 0);
  if (anyStaff && (!detail.project || !detail.service || !detail.tag?.id)) {
    return 'Choose a Clockify project, service and tag before booking therapists.';
  }

  const billingByClient = new Map(detail.clients.map((c) => [c.clientId, c.billing ?? null]));
  const incompleteSession = detail.days.some((d) =>
    d.clients.some((c) => billingByClient.get(c.clientId) === 'session' && (!c.staffId || !c.serviceId)),
  );
  if (incompleteSession) return 'Choose a therapist and service for every regular session before booking.';

  const unbookedStaff = detail.days.some((d) => d.staff.some((s) => !s.booked));
  const unbookedSession = detail.days.some((d) =>
    d.clients.some((c) => billingByClient.get(c.clientId) === 'session' && !c.booked),
  );
  if (!unbookedStaff && !unbookedSession) {
    const anyBooked = hasAnyBookedRow(detail);
    return anyBooked ? 'Everything is already booked in Clockify.' : 'Nothing to book in Clockify yet.';
  }

  return null;
}
