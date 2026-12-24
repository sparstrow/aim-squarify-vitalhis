import { Info, MapPin, DoorOpen, Repeat } from 'lucide-react';
import type { ProgramDetail } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { HelpTarget } from '@/components/help/help-target';
import { useMedia } from '@/lib/use-media';
import { EarlierDates } from './earlier-dates';
import { weeklyLabel } from './weekly-text';
import { formatDayTimeRange, formatMinutesShort, formatProgramDate } from './draft';
import { PROGRAMS_HELP } from './help';

/** Read-only program view for therapists and read-only users: no billing, no edit controls. */
export function ProgramReadOnlyView({ detail, isOwnOnly }: { detail: ProgramDetail; isOwnOnly: boolean }) {
  const compact = useMedia('(max-width: 1100px)');
  const hasPlace = !!(detail.location || detail.room);

  return (
    <div className="space-y-4">
      {isOwnOnly && (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Info className="size-4 shrink-0" aria-hidden="true" />
          You see only the days you&apos;re on.
        </p>
      )}

      {detail.weekly && (
        <p className="flex items-center gap-1.5 text-sm">
          <Repeat className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span>
            {weeklyLabel(detail.weekly)}, led by {detail.weekly.lead.name}
            {detail.weekly.endsOn && `, until ${formatProgramDate(detail.weekly.endsOn)}`}
          </span>
        </p>
      )}

      {hasPlace && (
        <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
          {detail.location && (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="size-4 shrink-0" aria-hidden="true" />
              {detail.location}
            </span>
          )}
          {detail.room && (
            <span className="inline-flex items-center gap-1.5">
              <DoorOpen className="size-4 shrink-0" aria-hidden="true" />
              {detail.room}
            </span>
          )}
        </div>
      )}

      <Card>
        <CardHeader className="max-md:px-4">
          <CardTitle>
            <HelpTarget help={PROGRAMS_HELP.readOnlySchedule}>Days</HelpTarget>
          </CardTitle>
        </CardHeader>
        <CardContent className="max-md:px-4">
          {detail.days.length === 0 ? (
            <p className="text-sm text-muted-foreground">No days scheduled yet.</p>
          ) : compact ? (
            <ul className="space-y-3" aria-label="Program days">
              {detail.days.map((day) => (
                <li key={day.id} className="space-y-2 rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-medium">{formatProgramDate(day.date)}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatDayTimeRange(day.start, day.minutes)} ({formatMinutesShort(day.minutes)})
                    </span>
                  </div>
                  {day.label && <p className="text-xs text-muted-foreground">{day.label}</p>}
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">Therapists</p>
                    {day.staff.length ? (
                      <div className="flex flex-wrap gap-1">
                        {day.staff.map((s) => (
                          <Badge key={s.staffId} variant="secondary" className="font-normal">
                            {s.name}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">None assigned</p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">Clients</p>
                    {day.clients.length ? (
                      <p className="text-sm break-words">{day.clients.map((c) => c.name).join(', ')}</p>
                    ) : (
                      <p className="text-xs text-muted-foreground">None listed</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-44">Date</TableHead>
                    <TableHead className="w-48">Time</TableHead>
                    <TableHead className="w-40">Label</TableHead>
                    <TableHead>Therapists</TableHead>
                    <TableHead>Clients</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detail.days.map((day) => (
                    <TableRow key={day.id} className="align-top">
                      <TableCell className="whitespace-nowrap font-medium">{formatProgramDate(day.date)}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {formatDayTimeRange(day.start, day.minutes)}
                        <span className="ml-1.5 text-xs text-muted-foreground">({formatMinutesShort(day.minutes)})</span>
                      </TableCell>
                      <TableCell className="whitespace-normal text-muted-foreground">{day.label ?? '—'}</TableCell>
                      <TableCell className="whitespace-normal">
                        {day.staff.length ? (
                          <div className="flex flex-wrap gap-1">
                            {day.staff.map((s) => (
                              <Badge key={s.staffId} variant="secondary" className="font-normal">
                                {s.name}
                              </Badge>
                            ))}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        {day.clients.length ? day.clients.map((c) => c.name).join(', ') : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <EarlierDates detail={detail} />
    </div>
  );
}
