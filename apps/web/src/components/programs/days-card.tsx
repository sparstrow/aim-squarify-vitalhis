import { useMemo, useState } from 'react';
import { CalendarPlus, Trash2 } from 'lucide-react';
import {
  PROGRAM_DAY_LABEL_MAX,
  PROGRAM_DAYS_MAX,
  type ProgramDetail,
  type ProgramOptions,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { HelpTarget } from '@/components/help/help-target';
import { useMedia } from '@/lib/use-media';
import { AddDaysDialog } from './add-days-dialog';
import { CopyTherapistsPopover, DayTimeEditor, TherapistsCell } from './day-therapists';
import { formatProgramDate, formatShortDay, isDayBooked, type DraftDay } from './draft';
import { PROGRAMS_HELP } from './help';
import { LOCKED_BOOKED_DAY_REASON, LockedHint } from './locked-hint';

export function DaysCard({
  detail,
  days,
  options,
  staffNameById,
  onAddDays,
  onUpdateDay,
  onRemoveDay,
  onCopyTherapists,
}: {
  detail: ProgramDetail;
  days: readonly DraftDay[];
  options: ProgramOptions;
  staffNameById: ReadonlyMap<string, string>;
  onAddDays: (added: { date: string; start: string; minutes: number }[]) => void;
  onUpdateDay: (key: string, updater: (day: DraftDay) => DraftDay) => void;
  onRemoveDay: (key: string) => void;
  onCopyTherapists: (sourceKey: string, targetKeys: string[]) => void;
}) {
  const compact = useMedia('(max-width: 1100px)');
  const [addOpen, setAddOpen] = useState(false);

  const existingDates = useMemo(() => new Set(days.map((d) => d.date)), [days]);
  const serverDayById = useMemo(() => new Map(detail.days.map((d) => [d.id, d])), [detail.days]);
  const sortedDays = useMemo(() => [...days].sort((a, b) => a.date.localeCompare(b.date)), [days]);

  return (
    <Card>
      <CardHeader className="max-md:px-4">
        <CardTitle>
          {detail.weekly ? <HelpTarget help={PROGRAMS_HELP.comingDates}>Coming dates</HelpTarget> : <HelpTarget help={PROGRAMS_HELP.daysAndTherapists}>Days and therapists</HelpTarget>}
        </CardTitle>
        <CardAction>
          <Button type="button" size="sm" variant="outline" onClick={() => setAddOpen(true)} disabled={days.length >= PROGRAM_DAYS_MAX}>
            <CalendarPlus aria-hidden="true" />
            Add days
          </Button>
        </CardAction>
      </CardHeader>

      <CardContent className="max-md:px-4">
        {sortedDays.length === 0 ? (
          <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            {detail.weekly ? 'No coming dates.' : 'No days yet.'} Click <span className="font-medium text-foreground">Add days</span> to pick {detail.weekly ? 'an extra date' : 'dates and times'}.
          </div>
        ) : compact ? (
          <ul className="space-y-3" aria-label="Program days">
            {sortedDays.map((day) => {
              const booked = isDayBooked(detail, day.id);
              const serverDay = day.id ? serverDayById.get(day.id) : undefined;
              const serverStaffById = new Map((serverDay?.staff ?? []).map((s) => [s.staffId, s]));
              const otherDays = sortedDays.filter((d) => d.key !== day.key);
              return (
                <li key={day.key} className="space-y-3 rounded-lg border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 font-medium">{formatProgramDate(day.date)}</p>
                    <LockedHint locked={booked} reason={LOCKED_BOOKED_DAY_REASON}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={booked}
                        aria-label={`Remove ${formatProgramDate(day.date)}`}
                        className="shrink-0 text-muted-foreground hover:text-destructive"
                        onClick={() => onRemoveDay(day.key)}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </LockedHint>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">Time</Label>
                    <DayTimeEditor
                      day={day}
                      locked={booked}
                      onChange={(patch) => onUpdateDay(day.key, (d) => ({ ...d, ...patch }))}
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">
                      <HelpTarget help={PROGRAMS_HELP.dayLabel}>Label</HelpTarget>
                    </Label>
                    <Input
                      value={day.label}
                      maxLength={PROGRAM_DAY_LABEL_MAX}
                      placeholder="Optional label"
                      aria-label={`Label for ${formatShortDay(day.date)}`}
                      onChange={(e) => onUpdateDay(day.key, (d) => ({ ...d, label: e.target.value }))}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-xs font-medium text-muted-foreground">Therapists</span>
                      <CopyTherapistsPopover
                        sourceDay={day}
                        otherDays={otherDays}
                        onCopy={(targets) => onCopyTherapists(day.key, targets)}
                      />
                    </div>
                    <TherapistsCell
                      day={day}
                      serverStaffById={serverStaffById}
                      staffNameById={staffNameById}
                      allStaff={options.staff}
                      onAdd={(staffId) =>
                        onUpdateDay(day.key, (d) => (d.staffIds.includes(staffId) ? d : { ...d, staffIds: [...d.staffIds, staffId] }))
                      }
                      onRemove={(staffId) =>
                        onUpdateDay(day.key, (d) => ({ ...d, staffIds: d.staffIds.filter((id) => id !== staffId) }))
                      }
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-44">Date</TableHead>
                  <TableHead className="w-72">Time</TableHead>
                  <TableHead className="w-44">
                    <HelpTarget help={PROGRAMS_HELP.dayLabel}>Label</HelpTarget>
                  </TableHead>
                  <TableHead>Therapists</TableHead>
                  <TableHead className="w-44 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedDays.map((day) => {
                  const booked = isDayBooked(detail, day.id);
                  const serverDay = day.id ? serverDayById.get(day.id) : undefined;
                  const serverStaffById = new Map((serverDay?.staff ?? []).map((s) => [s.staffId, s]));
                  const otherDays = sortedDays.filter((d) => d.key !== day.key);
                  return (
                    <TableRow key={day.key} className="align-top">
                      <TableCell className="whitespace-nowrap font-medium">{formatProgramDate(day.date)}</TableCell>
                      <TableCell>
                        <DayTimeEditor
                          day={day}
                          locked={booked}
                          onChange={(patch) => onUpdateDay(day.key, (d) => ({ ...d, ...patch }))}
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          value={day.label}
                          maxLength={PROGRAM_DAY_LABEL_MAX}
                          placeholder="Optional"
                          aria-label={`Label for ${formatShortDay(day.date)}`}
                          className="h-8 text-xs"
                          onChange={(e) => onUpdateDay(day.key, (d) => ({ ...d, label: e.target.value }))}
                        />
                      </TableCell>
                      <TableCell className="min-w-60 whitespace-normal">
                        <TherapistsCell
                          day={day}
                          serverStaffById={serverStaffById}
                          staffNameById={staffNameById}
                          allStaff={options.staff}
                          onAdd={(staffId) =>
                            onUpdateDay(day.key, (d) =>
                              d.staffIds.includes(staffId) ? d : { ...d, staffIds: [...d.staffIds, staffId] },
                            )
                          }
                          onRemove={(staffId) =>
                            onUpdateDay(day.key, (d) => ({ ...d, staffIds: d.staffIds.filter((id) => id !== staffId) }))
                          }
                        />
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <CopyTherapistsPopover
                            sourceDay={day}
                            otherDays={otherDays}
                            onCopy={(targets) => onCopyTherapists(day.key, targets)}
                          />
                          <LockedHint locked={booked} reason={LOCKED_BOOKED_DAY_REASON}>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              disabled={booked}
                              aria-label={`Remove ${formatProgramDate(day.date)}`}
                              className="text-muted-foreground hover:text-destructive"
                              onClick={() => onRemoveDay(day.key)}
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </Button>
                          </LockedHint>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>

      <AddDaysDialog open={addOpen} onOpenChange={setAddOpen} existingDates={existingDates} onAdd={onAddDays} />
    </Card>
  );
}
