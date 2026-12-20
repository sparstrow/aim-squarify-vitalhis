import { useState } from 'react';
import { Check, ChevronsUpDown, X } from 'lucide-react';
import type { NamedOption, ProgramOptions } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

const NONE = '__none__';
const enc = (s: string) => `v:${s}`;
const dec = (s: string) => (s === NONE ? null : s.slice(2));

/**
 * Searchable single-select combobox that supports clearing back to "Not set" and preserves
 * an existing value even if it is no longer in the active options list.
 */
export function OptionalCombobox({
  id,
  value,
  fallbackName,
  options,
  placeholder,
  searchPlaceholder = 'Search…',
  onChange,
  disabled,
}: {
  id: string;
  value: string | null;
  fallbackName?: string | null;
  options: readonly NamedOption[];
  placeholder: string;
  searchPlaceholder?: string;
  onChange: (id: string | null, name: string | null) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = value ? options.find((o) => o.id === value) : undefined;
  const label = selected?.name ?? (value && fallbackName ? fallbackName : null);

  return (
    <div className="flex min-w-0 items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className="min-w-0 flex-1 justify-between font-normal"
          >
            <span className={cn('truncate', !label && 'text-muted-foreground')}>{label ?? placeholder}</span>
            <ChevronsUpDown className="shrink-0 text-muted-foreground" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
          <Command>
            <CommandInput placeholder={searchPlaceholder} />
            <CommandList>
              <CommandEmpty>No match.</CommandEmpty>
              <CommandGroup>
                {value && (
                  <CommandItem
                    value="__clear__ not set none"
                    onSelect={() => {
                      onChange(null, null);
                      setOpen(false);
                    }}
                  >
                    <Check className="opacity-0" aria-hidden="true" />
                    <span className="text-muted-foreground">Not set</span>
                  </CommandItem>
                )}
                {options.map((o) => (
                  <CommandItem
                    key={o.id}
                    value={`${o.name} ${o.id}`}
                    onSelect={() => {
                      onChange(o.id, o.name);
                      setOpen(false);
                    }}
                  >
                    <Check className={cn(o.id === value ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                    <span className="truncate">{o.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value && !disabled && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0 text-muted-foreground"
          onClick={() => onChange(null, null)}
          aria-label={`Clear ${placeholder.toLowerCase()}`}
        >
          <X className="size-3.5" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

/** Location and Room selects driven by `/api/programs/options`. */
export function ProgramLocationSelect({
  id,
  value,
  locations,
  disabled,
  onChange,
}: {
  id: string;
  value: string | null;
  locations: ProgramOptions['locations'];
  disabled?: boolean;
  onChange: (location: string | null) => void;
}) {
  const known = value ? locations.find((l) => l.clockifyValue === value || l.name === value) : undefined;
  const selectVal = value ? enc(known?.clockifyValue ?? value) : NONE;
  return (
    <Select value={selectVal} onValueChange={(v) => onChange(dec(v))} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder="Not set" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>Not set</SelectItem>
        {locations.map((l) => (
          <SelectItem key={l.id} value={enc(l.clockifyValue)}>
            {l.name}
          </SelectItem>
        ))}
        {value && !known && <SelectItem value={enc(value)}>{value}</SelectItem>}
      </SelectContent>
    </Select>
  );
}

export function ProgramRoomSelect({
  id,
  locationValue,
  value,
  locations,
  disabled,
  onChange,
}: {
  id: string;
  locationValue: string | null;
  value: string | null;
  locations: ProgramOptions['locations'];
  disabled?: boolean;
  onChange: (room: string | null) => void;
}) {
  const loc = locationValue ? locations.find((l) => l.clockifyValue === locationValue || l.name === locationValue) : undefined;
  const rooms = loc?.rooms ?? [];
  const known = value ? rooms.find((r) => r.clockifyValue === value || r.name === value) : undefined;
  const selectVal = value ? enc(known?.clockifyValue ?? value) : NONE;
  return (
    <Select value={selectVal} onValueChange={(v) => onChange(dec(v))} disabled={disabled || !loc}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={loc ? (rooms.length ? 'Not set' : 'No rooms at this location') : 'Pick a location first'} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>Not set</SelectItem>
        {rooms.map((r) => (
          <SelectItem key={r.id} value={enc(r.clockifyValue)}>
            {r.name}
          </SelectItem>
        ))}
        {value && !known && <SelectItem value={enc(value)}>{value}</SelectItem>}
      </SelectContent>
    </Select>
  );
}
