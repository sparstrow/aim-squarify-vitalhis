import { useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { isOtherLocation, usualLocationText, type AppointmentFilterOptions, type RoomAvailability, type RoomAvailabilityQuery, type UsualLocation } from '@vitalhis/shared';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { HelpTarget } from '@/components/help/help-target';
import { ADMIN_HELP } from '@/components/locations/help';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { locationsQuery, normValue } from '@/lib/locations';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

/**
 * Location and Room for a session being edited. Location is one of ours; Room lists that location's
 * rooms for the service's discipline, with the space each has at the session's time. Full rooms are
 * shown but can't be picked. Without locations.read it falls back to free text with suggestions.
 */

const NONE = '__none__';
/** Select values are prefixed so a Clockify value can never clash with NONE. */
const v = (s: string) => `v:${s}`;
const unv = (s: string) => (s === NONE ? '' : s.slice(2));

interface Props {
  idPrefix: string;
  /** The session being edited, or (booking a new one) the therapist it's for. */
  appointmentId?: string;
  staffId?: string | null;
  location: string;
  room: string;
  /** The form's current time, client (Clockify project id) and service name. */
  start: Date | null;
  end: Date | null;
  projectId: string | null;
  service: string | null;
  /** Where the client has this service: listed first, with a warning when another one is picked. */
  usual?: UsualLocation | null;
  onChange: (patch: { location?: string; room?: string }) => void;
  /** Why the session can't be saved with this room (full), or null. */
  onBlocked: (reason: string | null) => void;
  /** Suggestions for the free-text fallback. */
  suggestions?: AppointmentFilterOptions;
}

export function PlacePicker(p: Props) {
  const canRead = useCan('locations.read');
  const locations = useQuery({ ...locationsQuery, enabled: canRead, staleTime: 5 * 60_000 });
  const known = locations.data?.locations.find((l) => normValue(l.clockifyValue) === normValue(p.location));

  const body: RoomAvailabilityQuery | null =
    known && p.start && p.end && p.start < p.end && (p.appointmentId || p.staffId)
      ? { ...(p.appointmentId ? { appointmentId: p.appointmentId } : { staffId: p.staffId! }), start: p.start.toISOString(), end: p.end.toISOString(), location: known.clockifyValue, projectId: p.projectId, service: p.service }
      : null;
  const availability = useQuery({
    queryKey: ['locations', 'room-availability', body],
    queryFn: () => api<RoomAvailability>('/locations/room-availability', { method: 'POST', body }),
    enabled: !!body,
    placeholderData: (prev) => prev,
  });

  const rooms = body ? (availability.data?.rooms ?? []) : [];
  const current = p.room ? rooms.find((r) => normValue(r.clockifyValue) === normValue(p.room)) : undefined;
  const blocked = current?.full ? `${current.name} is full at this time. Pick another room or time.` : null;
  const { onBlocked } = p;
  useEffect(() => onBlocked(blocked), [blocked, onBlocked]);

  const other = p.usual && isOtherLocation(p.location, p.usual.value) && (
    <p className="col-span-2 flex items-start gap-1.5 text-xs text-warning max-md:col-span-1" role="status">
      <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      {usualLocationText(p.usual.name)}
    </p>
  );
  if (!canRead) return <FreeText {...p} other={other} />;

  const all = locations.data?.locations ?? [];
  const theirs = p.usual ? all.filter((l) => normValue(l.clockifyValue) === normValue(p.usual!.value)) : [];
  const option = (l: (typeof all)[number]) => (
    <SelectItem key={l.id} value={v(l.clockifyValue)}>
      {l.name}
    </SelectItem>
  );

  const discipline = availability.data?.discipline ?? null;
  const fitting = rooms.filter((r) => r.fitsDiscipline || r.id === current?.id);
  const otherCount = rooms.length - fitting.length;
  const units = [...new Set(fitting.map((r) => r.unitName))];
  const free = fitting.filter((r) => !r.full).length;

  return (
    <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
      <div className="space-y-1.5">
        <Label htmlFor={`${p.idPrefix}-location`}><HelpTarget help={ADMIN_HELP.placePickerLocation}>Location</HelpTarget></Label>
        <Select
          value={p.location ? v(known?.clockifyValue ?? p.location) : NONE}
          onValueChange={(x) => p.onChange({ location: unv(x), room: '' })}
          disabled={locations.isPending}
        >
          <SelectTrigger id={`${p.idPrefix}-location`} className="w-full">
            <SelectValue placeholder={locations.isPending ? 'Loading…' : 'Not set'} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Not set</SelectItem>
            {theirs.length ? (
              <>
                <SelectGroup>
                  <SelectLabel>This client’s location</SelectLabel>
                  {theirs.map(option)}
                </SelectGroup>
                {all.length > theirs.length && (
                  <SelectGroup>
                    <SelectLabel>Other locations</SelectLabel>
                    {all.filter((l) => !theirs.includes(l)).map(option)}
                  </SelectGroup>
                )}
              </>
            ) : (
              all.map(option)
            )}
            {p.location && !known && <SelectItem value={v(p.location)}>{p.location} (not a location here)</SelectItem>}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${p.idPrefix}-room`}><HelpTarget help={ADMIN_HELP.placePickerRoom}>Room</HelpTarget></Label>
        <Select value={p.room ? v(current?.clockifyValue ?? p.room) : NONE} onValueChange={(x) => p.onChange({ room: unv(x) })} disabled={!known || !body}>
          <SelectTrigger id={`${p.idPrefix}-room`} className="w-full" aria-invalid={!!blocked} aria-describedby={`${p.idPrefix}-room-hint`}>
            <SelectValue placeholder={!known ? 'Pick a location first' : availability.isPending ? 'Loading…' : 'Not set'} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Not set</SelectItem>
            {units.map((unit) => (
              <SelectGroup key={unit ?? ''}>
                {units.length > 1 && <SelectLabel>{unit ?? 'Not in a unit'}</SelectLabel>}
                {fitting
                  .filter((r) => r.unitName === unit)
                  .map((r) => (
                    <SelectItem key={r.id} value={v(r.clockifyValue)} disabled={r.full} textValue={r.name}>
                      <span className="flex w-full min-w-48 items-center justify-between gap-3">
                        <span>{r.name}</span>
                        <Space room={r} />
                      </span>
                    </SelectItem>
                  ))}
              </SelectGroup>
            ))}
            {p.room && !current && <SelectItem value={v(p.room)}>{p.room} (not a room here)</SelectItem>}
          </SelectContent>
        </Select>
      </div>
      {other}
      <p id={`${p.idPrefix}-room-hint`} className={cn('col-span-2 text-xs max-md:col-span-1', blocked ? 'font-medium text-destructive' : 'text-muted-foreground')} role={blocked ? 'alert' : undefined}>
        {blocked ??
          (known && body && availability.data
            ? `${free} of ${fitting.length} ${discipline ? `${discipline.name} ` : ''}rooms have space at this time.${otherCount ? ` ${otherCount} for other disciplines not shown.` : ''}`
            : null)}
      </p>
    </div>
  );
}

function Space({ room }: { room: RoomAvailability['rooms'][number] }) {
  const left = room.capacity - room.inUse;
  const text: ReactNode = room.full ? 'Full' : room.joins ? 'Joins a session here' : `${left} of ${room.capacity} free`;
  return <span className={cn('text-xs tabular-nums', room.full ? 'font-medium text-destructive' : 'text-muted-foreground')}>{text}</span>;
}

function FreeText({ other, ...p }: Props & { other: ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
      <div className="space-y-1.5">
        <Label htmlFor={`${p.idPrefix}-location`}><HelpTarget help={ADMIN_HELP.placePickerLocation}>Location</HelpTarget></Label>
        <Input id={`${p.idPrefix}-location`} list={`${p.idPrefix}-locations`} value={p.location} maxLength={100} placeholder="Not set" onChange={(e) => p.onChange({ location: e.target.value })} autoComplete="off" />
        <datalist id={`${p.idPrefix}-locations`}>
          {p.suggestions?.location.values.map((x) => <option key={x.name} value={x.name} />)}
        </datalist>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${p.idPrefix}-room`}><HelpTarget help={ADMIN_HELP.placePickerRoom}>Room</HelpTarget></Label>
        <Input id={`${p.idPrefix}-room`} list={`${p.idPrefix}-rooms`} value={p.room} maxLength={100} placeholder="Not set" onChange={(e) => p.onChange({ room: e.target.value })} autoComplete="off" />
        <datalist id={`${p.idPrefix}-rooms`}>
          {p.suggestions?.room.values.map((x) => <option key={x.name} value={x.name} />)}
        </datalist>
      </div>
      {other}
    </div>
  );
}
