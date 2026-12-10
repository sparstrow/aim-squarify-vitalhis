import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  BOOKING_STATUSES,
  BOOKING_STATUS_LABELS,
  CAREER_START_MIN_YEAR,
  STATUS_NOTE_MAX,
  WEEK_HOURS_MAX,
  careerStartFromYears,
  staffDetailsUpdateSchema,
  yearsOfExperience,
  type BookingStatus,
  type StaffDetailsUpdate,
  type StaffMember,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useReplaceMember } from '@/components/staff-panel';
import { api } from '@/lib/api';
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

/** Plain-language problem with the weekly hours goal, or null. */
function weekHoursIssue(min: number | null, max: number | null): string | null {
  for (const v of [min, max]) {
    if (v === null) continue;
    if (!Number.isFinite(v) || v < 0 || v > WEEK_HOURS_MAX) return `Enter hours from 0 to ${WEEK_HOURS_MAX}.`;
    if (v * 2 !== Math.round(v * 2)) return 'Use whole or half hours.';
  }
  if (max === 0) return 'The maximum must be more than 0.';
  if (min !== null && max !== null && min > max) return 'The minimum can’t be more than the maximum.';
  return null;
}

export function DetailsDialog({ member, onClose }: { member: StaffMember; onClose: () => void }) {
  const replaceMember = useReplaceMember();
  const today = new Date();
  const thisYear = today.getFullYear();
  const [jobTitle, setJobTitle] = useState(member.jobTitle ?? '');
  const [clinicStartOn, setClinicStartOn] = useState(member.clinicStartOn ?? '');
  const [lastDay, setLastDay] = useState(member.lastDay ?? '');
  const [bookingStatus, setBookingStatus] = useState<BookingStatus>(member.bookingStatus);
  const [statusNote, setStatusNote] = useState(member.statusNote ?? '');
  const [minHours, setMinHours] = useState(member.minWeekHours === null ? '' : String(member.minWeekHours));
  const [maxHours, setMaxHours] = useState(member.maxWeekHours === null ? '' : String(member.maxWeekHours));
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
    jobTitle: jobTitle.trim() || null,
    clinicStartOn: clinicStartOn || null,
    careerStart,
    lastDay: lastDay || null,
    bookingStatus,
    statusNote: statusNote.trim() || null,
    minWeekHours: minHours.trim() ? Number(minHours) : null,
    maxWeekHours: maxHours.trim() ? Number(maxHours) : null,
  };
  const hoursIssue = weekHoursIssue(body.minWeekHours ?? null, body.maxWeekHours ?? null);
  const check = staffDetailsUpdateSchema.safeParse(body);
  const clinicInFuture = !!clinicStartOn && clinicStartOn > format(today, 'yyyy-MM-dd');
  const valid = check.success && !careerInvalid;

  const save = useMutation({
    mutationFn: () => api<StaffMember>(`/staff/${member.id}/details`, { method: 'PUT', body }),
    onSuccess: (updated) => {
      replaceMember(updated);
      toast.success('Details saved');
      onClose();
    },
  });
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
            <p className="text-xs text-muted-foreground">Leave empty if they aren’t leaving. After it, calendars show them as left and sessions are flagged.</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="details-booking">
              <HelpTarget help={STAFF_HELP.booking} current={bookingStatus}>
                Booking
              </HelpTarget>
            </Label>
            <Select value={bookingStatus} onValueChange={(v) => setBookingStatus(v as BookingStatus)}>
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
              {bookingStatus === 'no_new_clients'
                ? 'Keeps their current clients. Booking someone new for them shows a warning.'
                : bookingStatus === 'not_bookable'
                  ? 'Doesn’t take sessions (e.g. supervisors). Left out of the booking form unless searched for.'
                  : 'Can be booked with any client.'}
            </p>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm leading-none font-medium">
              <HelpTarget help={STAFF_HELP.weekHours}>Hours a week</HelpTarget>
            </legend>
            <div className="flex items-center gap-2">
              <Label htmlFor="details-min-hours" className="text-xs font-normal text-muted-foreground">
                Min
              </Label>
              <Input
                id="details-min-hours"
                type="number"
                inputMode="decimal"
                min={0}
                max={WEEK_HOURS_MAX}
                step={0.5}
                value={minHours}
                onChange={(e) => setMinHours(e.target.value)}
                className="w-24"
                aria-invalid={!!hoursIssue}
              />
              <Label htmlFor="details-max-hours" className="text-xs font-normal text-muted-foreground">
                Max
              </Label>
              <Input
                id="details-max-hours"
                type="number"
                inputMode="decimal"
                min={0.5}
                max={WEEK_HOURS_MAX}
                step={0.5}
                value={maxHours}
                onChange={(e) => setMaxHours(e.target.value)}
                className="w-24"
                aria-invalid={!!hoursIssue}
              />
              <span className="text-sm text-muted-foreground">h</span>
            </div>
            <p className={hoursIssue ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
              {hoursIssue ?? 'Booked hours are checked against this in the Staff week view. Leave either empty for no limit.'}
            </p>
          </fieldset>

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
                    'h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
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

          {(save.isError || (!check.success && !careerInvalid && !hoursIssue)) && (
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
