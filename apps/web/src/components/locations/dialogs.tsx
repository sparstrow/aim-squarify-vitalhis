import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  ROOM_CAPACITY_MAX,
  locationInputSchema,
  roomInputSchema,
  unitInputSchema,
  type Location,
  type LocationInput,
  type LocationsResponse,
  type Room,
  type RoomInput,
  type Unit,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { ADMIN_HELP } from '@/components/locations/help';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { disciplineTone, locationsKey } from '@/lib/locations';
import { cn } from '@/lib/utils';

/** Add / edit dialogs for locations, units and rooms, and one confirm for removing any of them. */

function useSave<T>(fn: () => Promise<T>, done: string, onDone: (v: T) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (v) => {
      await queryClient.invalidateQueries({ queryKey: locationsKey });
      toast.success(done);
      onDone(v);
    },
  });
}

function FormDialog({
  title,
  help,
  description,
  submit,
  error,
  pending,
  canSubmit,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  help?: HelpEntry;
  description: ReactNode;
  submit: string;
  error: string | undefined;
  pending: boolean;
  canSubmit: boolean;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const handle = (e: FormEvent) => {
    e.preventDefault();
    if (canSubmit && !pending) onSubmit();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{help ? <HelpTarget help={help}>{title}</HelpTarget> : title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handle} className="space-y-4" noValidate>
          {children}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit || pending}>
              {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({ id, label, help, hint, children }: { id: string; label: string; help?: HelpEntry; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{help ? <HelpTarget help={help}>{label}</HelpTarget> : label}</Label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

export function LocationDialog({ location, onClose, onSaved }: { location: Location | null; onClose: () => void; onSaved?: (l: Location) => void }) {
  const [name, setName] = useState(location?.name ?? '');
  const [value, setValue] = useState(location?.clockifyValue ?? '');
  const [valueTouched, setValueTouched] = useState(!!location);
  const [address, setAddress] = useState(location?.address ?? '');
  const body: LocationInput = { name, clockifyValue: valueTouched ? value : name, address };
  const check = locationInputSchema.safeParse(body);
  const save = useSave(
    () => (location ? api<Location>(`/locations/${location.id}`, { method: 'PUT', body }) : api<Location>('/locations', { method: 'POST', body })),
    location ? 'Location saved' : 'Location added',
    (l) => {
      onSaved?.(l);
      onClose();
    },
  );
  const renamed = location && check.success && check.data.clockifyValue !== location.clockifyValue;
  return (
    <FormDialog
      title={location ? `Edit ${location.name}` : 'Add a location'}
      description="A clinic site. Sessions are linked to it by Clockify’s Location field."
      submit={location ? 'Save' : 'Add location'}
      error={save.isError ? save.error.message : undefined}
      pending={save.isPending}
      canSubmit={check.success}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <Field id="loc-name" label="Name">
        <Input id="loc-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      <Field
        id="loc-value"
        label="Value in Clockify’s Location field"
        help={ADMIN_HELP.clockifyLocation}
        hint={renamed ? 'Sessions in Clockify keep the old value until they are edited there.' : 'What staff pick or type in Clockify for this place.'}
      >
        <Input
          id="loc-value"
          value={valueTouched ? value : name}
          maxLength={120}
          onChange={(e) => {
            setValueTouched(true);
            setValue(e.target.value);
          }}
          aria-describedby="loc-value-hint"
        />
      </Field>
      <Field id="loc-address" label="Address (optional)">
        <Input id="loc-address" value={address} maxLength={200} onChange={(e) => setAddress(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export function UnitDialog({ location, unit, onClose }: { location: Location; unit: Unit | null; onClose: () => void }) {
  const [name, setName] = useState(unit?.name ?? '');
  const check = unitInputSchema.safeParse({ name });
  const save = useSave(
    () =>
      unit
        ? api<Unit>(`/locations/${location.id}/units/${unit.id}`, { method: 'PUT', body: { name } })
        : api<Unit>(`/locations/${location.id}/units`, { method: 'POST', body: { name } }),
    unit ? 'Unit renamed' : 'Unit added',
    onClose,
  );
  return (
    <FormDialog
      title={unit ? `Rename ${unit.name}` : `Add a unit to ${location.name}`}
      description="A building or suite within the location, such as “Unit 212”. Rooms can sit in a unit or directly under the location."
      submit={unit ? 'Save' : 'Add unit'}
      error={save.isError ? save.error.message : undefined}
      pending={save.isPending}
      canSubmit={check.success}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <Field id="unit-name" label="Name">
        <Input id="unit-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
    </FormDialog>
  );
}

const NO_UNIT = '__none__';

export function RoomDialog({
  location,
  room,
  defaultUnitId,
  initialValue,
  disciplines,
  onClose,
}: {
  location: Location;
  room: Room | null;
  defaultUnitId: string | null;
  /** A Room no. value seen in Clockify, to add as a room. */
  initialValue?: string;
  disciplines: LocationsResponse['disciplines'];
  onClose: () => void;
}) {
  const [name, setName] = useState(room?.name ?? initialValue ?? '');
  const [unitId, setUnitId] = useState<string | null>(room ? room.unitId : defaultUnitId);
  const [value, setValue] = useState(room?.clockifyValue ?? initialValue ?? '');
  const [valueTouched, setValueTouched] = useState(!!room || !!initialValue);
  const [capacity, setCapacity] = useState(String(room?.capacity ?? 2));
  const [disciplineIds, setDisciplineIds] = useState<string[]>(room?.disciplineIds ?? []);

  const unitName = location.units.find((u) => u.id === unitId)?.name;
  const suggested = unitName ? `${unitName.replace(/^unit\s+/i, '')} ${name}`.trim() : name;
  const body: RoomInput = { name, unitId, clockifyValue: valueTouched ? value : suggested, capacity: Number(capacity), disciplineIds };
  const check = roomInputSchema.safeParse(body);
  const save = useSave(
    () =>
      room
        ? api<Room>(`/locations/${location.id}/rooms/${room.id}`, { method: 'PUT', body })
        : api<Room>(`/locations/${location.id}/rooms`, { method: 'POST', body }),
    room ? 'Room saved' : 'Room added',
    onClose,
  );
  const toggle = (id: string, on: boolean) => setDisciplineIds((x) => (on ? [...x, id] : x.filter((y) => y !== id)));

  return (
    <FormDialog
      title={room ? `Edit ${room.name}` : `Add a room at ${location.name}`}
      description="Capacity is in sessions at once. A child with their therapist is one session; an assistant or supervisor joining, or a dyad, is still one."
      submit={room ? 'Save' : 'Add room'}
      error={save.isError ? save.error.message : !check.success && name ? check.error.issues[0]?.message : undefined}
      pending={save.isPending}
      canSubmit={check.success}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <Field id="room-name" label="Name">
        <Input id="room-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      {location.units.length > 0 && (
        <Field id="room-unit" label="Unit" help={ADMIN_HELP.roomUnit}>
          <Select value={unitId ?? NO_UNIT} onValueChange={(v) => setUnitId(v === NO_UNIT ? null : v)}>
            <SelectTrigger id="room-unit" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_UNIT}>No unit</SelectItem>
              {location.units.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      <Field id="room-value" label="Value in Clockify’s Room no. field" help={ADMIN_HELP.clockifyRoom} hint="Unique at this location. Staff type it on the session in Clockify.">
        <Input
          id="room-value"
          value={valueTouched ? value : suggested}
          maxLength={120}
          onChange={(e) => {
            setValueTouched(true);
            setValue(e.target.value);
          }}
          className="font-mono"
          aria-describedby="room-value-hint"
        />
      </Field>
      <Field id="room-capacity" label="Capacity (sessions at once)" help={ADMIN_HELP.capacity}>
        <Input
          id="room-capacity"
          type="number"
          inputMode="numeric"
          min={1}
          max={ROOM_CAPACITY_MAX}
          value={capacity}
          onChange={(e) => setCapacity(e.target.value)}
          className="w-28"
          aria-invalid={!check.success && check.error.issues.some((i) => i.path[0] === 'capacity')}
        />
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">
          <HelpTarget help={ADMIN_HELP.roomDisciplines}>For</HelpTarget>
        </legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {disciplines.map((d) => (
            <label key={d.id} className="flex items-center gap-2 text-sm">
              <Checkbox checked={disciplineIds.includes(d.id)} onCheckedChange={(v) => toggle(d.id, v === true)} />
              <span className={cn('size-2 rounded-full', disciplineTone(disciplines, d.id).dot)} aria-hidden="true" />
              {d.name}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">None ticked: any discipline.</p>
      </fieldset>
    </FormDialog>
  );
}

export function RemoveDialog({ title, description, path, done, onClose, onRemoved }: { title: string; description: ReactNode; path: string; done: string; onClose: () => void; onRemoved?: () => void }) {
  const remove = useSave(() => api<void>(path, { method: 'DELETE' }), done, () => {
    onRemoved?.();
    onClose();
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {remove.isError && (
          <p role="alert" className="text-sm text-destructive">
            {remove.error.message}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep it
          </Button>
          <Button variant="destructive" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {remove.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
