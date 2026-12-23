import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { AlertTriangle, CalendarX2, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  BOOKING_STATUSES,
  BOOKING_STATUS_LABELS,
  CAREER_START_MIN_YEAR,
  STAFF_FULL_NAME_MAX,
  STATUS_NOTE_MAX,
  careerStartFromYears,
  staffDetailsUpdateSchema,
  yearsOfExperience,
  type BookingStatus,
  type LastDayEffects,
  type StaffDetailsUpdate,
  type StaffMember,
  needsSwitch,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useReplaceMember } from '@/components/staff-panel';
import { SwitchDialog, caseloadQuery } from '@/components/caseload/switch-dialog';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { HelpTarget } from '@/components/help/help-target';
import { STAFF_HELP } from './help';

/**
 * Header details of a staff profile: job title, when they joined the clinic, and when their career
 * started. Career start can be entered as a year (and month, if known) or as years of experience;
 * either way a year and month are stored, and experience is worked out from it, so it keeps counting.
 */

const MONTHS = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat(undefined, { month: 'long' }).format(new Date(2000, i, 1)));
const MONTH_SHORT = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat(undefined, { month: 'short' }).format(new Date(2000, i, 1)));
const NO_MONTH = 'none';

export const yearsText = (n: number) => (n < 1 ? 'Less than a year' : `${n} ${n === 1 ? 'year' : 'years'}`);
export const careerStartText = (c: { year: number; month: number | null }) => (c.month ? `${MONTH_SHORT[c.month - 1]} ${c.year}` : String(c.year));

/** Whole years between a date (YYYY-MM-DD) and today. */
export function yearsSince(isoDate: string, today = new Date()): number {
  const [y, m] = isoDate.split('-').map(Number) as [number, number];
  return yearsOfExperience({ year: y, month: m }, today);
}

type Mode = 'start' | 'years';

export function DetailsDialog({ member, onClose }: { member: StaffMember; onClose: () => void }) {
  const replaceMember = useReplaceMember();
  const canPlan = useCan('schedule.plan');
  const today = new Date();
  const thisYear = today.getFullYear();
  const [fullName, setFullName] = useState(member.fullName ?? '');
  const [jobTitle, setJobTitle] = useState(member.jobTitle ?? '');
  const [clinicStartOn, setClinicStartOn] = useState(member.clinicStartOn ?? '');
  const [lastDay, setLastDay] = useState(member.lastDay ?? '');
  const [bookingStatus, setBookingStatus] = useState<BookingStatus>(member.bookingStatus);
  const [statusNote, setStatusNote] = useState(member.statusNote ?? '');
  const [mode, setMode] = useState<Mode>('start');
  const [year, setYear] = useState(member.careerStart ? String(member.careerStart.year) : '');
  const [month, setMonth] = useState(member.careerStart?.month ? String(member.careerStart.month) : NO_MONTH);
  const [years, setYears] = useState(member.careerStart ? String(yearsOfExperience(member.careerStart, today)) : '');

  // What will be stored, from whichever way it was entered.
  const careerStart =
    mode === 'start'
      ? year.trim()
        ? { year: Number(year), month: month === NO_MONTH ? null : Number(month) }
        : null
      : years.trim()
        ? careerStartFromYears(Number(years), today)
        : null;
  const careerInvalid =
    careerStart !== null &&
    (!Number.isInteger(careerStart.year) ||
      careerStart.year < CAREER_START_MIN_YEAR ||
      careerStart.year > thisYear ||
      (careerStart.year === thisYear && (careerStart.month ?? 1) > today.getMonth() + 1) ||
      (mode === 'years' && (!Number.isInteger(Number(years)) || Number(years) < 0)));

  const body: StaffDetailsUpdate = {
    fullName: fullName.trim() || null,
    jobTitle: jobTitle.trim() || null,
    clinicStartOn: clinicStartOn || null,
    careerStart,
    lastDay: lastDay || null,
    bookingStatus,
    statusNote: statusNote.trim() || null,
  };
  const check = staffDetailsUpdateSchema.safeParse(body);
  const clinicInFuture = !!clinicStartOn && clinicStartOn > format(today, 'yyyy-MM-dd');
  const valid = check.success && !careerInvalid;

  // What the last day changed on its own, shown before the dialog closes.
  const [effects, setEffects] = useState<{ effects: LastDayEffects; lastDay: string; bookingTo: BookingStatus } | null>(null);
  const save = useMutation({
    mutationFn: () => api<StaffMember & { lastDayEffects: LastDayEffects | null }>(`/staff/${member.id}/details`, { method: 'PUT', body }),
    onSuccess: ({ lastDayEffects, ...updated }) => {
      replaceMember(updated);
      toast.success('Details saved');
      if (lastDayEffects && updated.lastDay) setEffects({ effects: lastDayEffects, lastDay: updated.lastDay, bookingTo: updated.bookingStatus });
      else onClose();
    },
  });
  // What saving will do to booking on its own, said before they save: a last day already passed
  // makes them inactive and Not bookable; a later one closes Open to new clients.
  const lastDayNew = !!lastDay && lastDay !== member.lastDay;
  const lastDayPast = lastDayNew && lastDay < format(today, 'yyyy-MM-dd');
  const closesBooking = !lastDayPast && lastDayNew && member.active && member.bookingStatus === 'open' && bookingStatus === 'open';
  // Clients who have only them: said before saving, and offered to be switched after.
  const caseload = useQuery({ ...caseloadQuery(member.id), enabled: canPlan && lastDayNew });
  const toHandOver = new Set(caseload.data?.rows.filter((r) => r.keep && !r.endsOn).map((r) => r.clientId)).size;
  const bookingLocked = !member.active || lastDayPast;
  if (effects) return <LastDayDone staffId={member.id} name={member.name} {...effects} onClose={onClose} />;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (valid && !save.isPending) save.mutate();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={STAFF_HELP.details}>Edit details</HelpTarget>
          </DialogTitle>
          <DialogDescription>Shown at the top of {member.name}’s profile.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-5" noValidate>
          <div className="space-y-2">
            <Label htmlFor="details-full-name">
              <HelpTarget help={STAFF_HELP.fullName}>Full name</HelpTarget>
            </Label>
            <Input id="details-full-name" maxLength={STAFF_FULL_NAME_MAX} autoComplete="off" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Jane Marie Doe" />
            <p className="text-xs text-muted-foreground">Clockify name: {member.name} (changes in Clockify only).</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="details-title">Job title</Label>
            <Input id="details-title" maxLength={80} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} placeholder="e.g. Speech-Language Pathologist" />
          </div>

          <div className="space-y-2">
            <Label htmlFor="details-clinic">
              <HelpTarget help={STAFF_HELP.joined}>Joined the clinic</HelpTarget>
            </Label>
            <Input id="details-clinic" type="date" value={clinicStartOn} onChange={(e) => setClinicStartOn(e.target.value)} className="w-48" />
            {clinicStartOn && !clinicInFuture && <p className="text-xs text-muted-foreground">{yearsText(yearsSince(clinicStartOn))} at the clinic</p>}
            {clinicInFuture && <p className="text-xs text-muted-foreground">Starts in the future.</p>}
            <p className="text-xs text-muted-foreground">Their first day with clients: sessions before it are flagged.</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="details-last-day">
              <HelpTarget help={STAFF_HELP.lastDay}>Last day</HelpTarget>
            </Label>
            <Input id="details-last-day" type="date" value={lastDay} min={clinicStartOn || undefined} onChange={(e) => setLastDay(e.target.value)} className="w-48" />
            <p className="text-xs text-muted-foreground">
              Leave empty if they aren’t leaving. Saving one sets booking to No new clients; the day after it, they’re set to inactive and Not bookable, and their
              app account is turned off. A date already past does all of that when you save.
            </p>
            {lastDayNew && toHandOver > 0 && (
              <p role="alert" className="flex items-start gap-1.5 rounded-md border border-warning/50 bg-warning/10 px-2.5 py-2 text-xs">
                <AlertTriangle className="mt-px size-3.5 shrink-0 text-amber-800 dark:text-warning" aria-hidden="true" />
                {toHandOver === 1 ? '1 client has' : `${toHandOver} clients have`} only {member.name} for a service, with nobody to take over. After saving you can switch them.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="details-booking">
              <HelpTarget help={STAFF_HELP.booking} current={bookingStatus}>
                Booking
              </HelpTarget>
            </Label>
            <Select value={bookingLocked ? 'not_bookable' : bookingStatus} onValueChange={(v) => setBookingStatus(v as BookingStatus)} disabled={bookingLocked}>
              <SelectTrigger id="details-booking" className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BOOKING_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {BOOKING_STATUS_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {lastDayPast
                ? 'Will change to Not bookable when you save: the last day has passed, so they’ll be set to inactive.'
                : !member.active
                  ? 'Inactive, so always Not bookable. Set them back to active (Status) to change it.'
                  : closesBooking
                ? 'Will change to No new clients when you save, because a last day is set.'
                : bookingStatus === 'no_new_clients'
                ? 'Keeps their current clients. Booking someone new for them shows a warning.'
                : bookingStatus === 'not_bookable'
                  ? 'Doesn’t take sessions (e.g. supervisors). Left out of the booking form unless searched for.'
                  : 'Can be booked with any client.'}
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="details-note">
              <HelpTarget help={STAFF_HELP.statusNote}>Status note</HelpTarget>
            </Label>
            <Input id="details-note" maxLength={STATUS_NOTE_MAX} value={statusNote} onChange={(e) => setStatusNote(e.target.value)} placeholder="e.g. Leaving, hand over by Dec 17" />
            <p className="text-xs text-muted-foreground">For the team. Never health details.</p>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm leading-none font-medium">
              <HelpTarget help={STAFF_HELP.experienceInput}>Experience</HelpTarget>
            </legend>
            <p className="text-xs text-muted-foreground">When their career started. Years of experience are worked out from it and go up each year.</p>
            <div role="radiogroup" aria-label="Enter experience as" className="inline-flex rounded-lg border bg-muted/50 p-0.5">
              {(
                [
                  ['start', 'Career start'],
                  ['years', 'Years of experience'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  onClick={() => {
                    // Carry the value across, so switching shows the same thing the other way.
                    if (m === 'years' && careerStart && !careerInvalid) setYears(String(yearsOfExperience(careerStart, today)));
                    if (m === 'start' && careerStart && !careerInvalid) {
                      setYear(String(careerStart.year));
                      setMonth(careerStart.month ? String(careerStart.month) : NO_MONTH);
                    }
                    setMode(m);
                  }}
                  className={cn(
                    'h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground pointer-coarse:h-9 transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    mode === m && 'bg-background text-foreground shadow-sm',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {mode === 'start' ? (
              <div className="flex gap-2">
                <Select value={month} onValueChange={setMonth}>
                  <SelectTrigger className="w-40" aria-label="Month (optional)">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_MONTH}>Month (optional)</SelectItem>
                    {MONTHS.map((name, i) => (
                      <SelectItem key={name} value={String(i + 1)}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  inputMode="numeric"
                  aria-label="Year"
                  placeholder="Year"
                  min={CAREER_START_MIN_YEAR}
                  max={thisYear}
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  className="w-28"
                  aria-invalid={careerInvalid}
                />
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Input type="number" inputMode="numeric" aria-label="Years of experience" min={0} max={thisYear - CAREER_START_MIN_YEAR} value={years} onChange={(e) => setYears(e.target.value)} className="w-24" aria-invalid={careerInvalid} />
                <span className="text-sm text-muted-foreground">years</span>
              </div>
            )}
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {careerInvalid
                ? `Use a year from ${CAREER_START_MIN_YEAR} to ${thisYear}, not in the future.`
                : careerStart
                  ? mode === 'start'
                    ? `${yearsText(yearsOfExperience(careerStart, today))} of experience`
                    : `Career started around ${careerStartText(careerStart)}`
                  : 'Not set.'}
            </p>
          </fieldset>

          {(save.isError || (!check.success && !careerInvalid)) && (
            <p role="alert" className="text-sm text-destructive">
              {save.isError ? save.error.message : check.error?.issues[0]?.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The pop-up after saving a last day: what the app changed on its own. */
function LastDayDone({ staffId, name, effects, lastDay, bookingTo, onClose }: { staffId: string; name: string; effects: LastDayEffects; lastDay: string; bookingTo: BookingStatus; onClose: () => void }) {
  const day = format(new Date(`${lastDay}T12:00:00`), 'MMM d, yyyy');
  const [switching, setSwitching] = useState(false);
  const n = effects.clientsToHandOver;
  const check = effects.clientsToCheck;
  if (switching) return <SwitchDialog staffId={staffId} only={needsSwitch} onClose={onClose} />;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarX2 className="size-5 text-primary" aria-hidden="true" />
            <HelpTarget help={STAFF_HELP.lastDayChanges}>Last day saved</HelpTarget>
          </DialogTitle>
          <DialogDescription>{name}’s last day is {day}.</DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-2 pl-5 text-sm">
          {effects.bookingFrom && (
            <li>
              Booking changed from <strong>{BOOKING_STATUS_LABELS[effects.bookingFrom]}</strong> to <strong>{BOOKING_STATUS_LABELS[bookingTo]}</strong>.{' '}
              {bookingTo === 'not_bookable'
                ? 'They’re left out of the booking form unless searched for.'
                : 'They keep their current clients; booking someone new for them shows a warning.'}
            </li>
          )}
          {effects.setInactive ? (
            <li>
              That day has passed, so they’re now <strong>inactive</strong> and Not bookable
              {effects.accountTurnedOff ? ', and their app account is turned off' : ''}. Owners and admins get a notification.
            </li>
          ) : (
            <li>
              The day after it, the app sets them to <strong>inactive</strong> and Not bookable, turns their app account off and notifies owners and admins.
            </li>
          )}
          {n > 0 && (
            <li>
              <strong>{n === 1 ? '1 client needs' : `${n} clients need`}</strong> someone else: they have a recurring session with them, or only them for a service. {effects.setInactive ? 'Clients with only them show' : 'Once they’ve left, clients with only them show'} an issue on their Overview until someone is chosen.
            </li>
          )}
          {check > 0 && (
            <li>
              <strong>{check === 1 ? '1 more client sees' : `${check} more clients see`}</strong> them without a recurring session. Check {check === 1 ? 'it' : 'them'} on the Clients tab. Clients they only covered aren’t counted.
            </li>
          )}
        </ul>
        <DialogFooter>
          <Button variant={n > 0 ? 'outline' : 'default'} onClick={onClose} autoFocus={n === 0}>
            {n > 0 ? 'Later' : 'OK'}
          </Button>
          {n > 0 && (
            <Button onClick={() => setSwitching(true)} autoFocus>
              Switch clients
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
