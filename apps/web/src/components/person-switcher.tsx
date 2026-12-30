import { useState, type ReactNode } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/*
 * The name of the person whose profile is open, as a searchable list of everyone: what the client and
 * staff switchers share. In the top bar on desktop (`compact` off), beside the name in the profile
 * header on phones.
 */

export function PersonSwitcher({ name, noun, compact, children }: { name: string; noun: string; compact: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const label = `Switch ${noun}`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {compact ? (
          <Button type="button" variant="ghost" size="icon" className="shrink-0 text-muted-foreground" aria-label={label} title={label}>
            <ChevronsUpDown aria-hidden="true" />
          </Button>
        ) : (
          <Button type="button" variant="ghost" size="sm" className="min-w-0 shrink gap-1.5 px-1.5 text-sm" aria-label={`${name}. ${label}`} title={label}>
            <span className="truncate">{name}</span>
            <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-[min(20rem,calc(100vw-1.5rem))] p-0" align="start" collisionPadding={12}>
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

export interface PersonOption {
  id: string;
  name: string;
  /** Other text the search looks in. */
  also?: string;
}

/** Mounted only while the list is open, so the search starts empty each time. */
export function PersonList({
  noun,
  empty,
  openId,
  groups,
  error,
  onRetry,
  onPick,
  newTab,
}: {
  /** The plural, as in "Search clients". */
  noun: string;
  empty: string;
  openId: string;
  /** Undefined while loading. */
  groups: { heading: string; people: PersonOption[] }[] | undefined;
  error: Error | null;
  onRetry: () => void;
  onPick: (id: string) => void;
  /** The icon that opens a person in a new browser tab. */
  newTab: (p: PersonOption) => ReactNode;
}) {
  const [search, setSearch] = useState('');

  if (error) {
    return (
      <div className="space-y-2 p-4 text-sm">
        <p role="alert">{error.message}</p>
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (groups ?? [])
    .map((g) => ({
      heading: g.heading,
      people: g.people
        .filter((p) => {
          const text = `${p.name} ${p.also ?? ''}`.toLowerCase();
          return words.every((w) => text.includes(w));
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .filter((g) => g.people.length > 0);

  return (
    <Command shouldFilter={false} label={`Search ${noun}`}>
      <CommandInput placeholder={`Search ${noun}…`} value={search} onValueChange={setSearch} />
      <CommandList>
        {!groups ? (
          <p className="py-6 text-center text-sm text-muted-foreground" aria-busy="true">
            Loading {noun}…
          </p>
        ) : (
          <CommandEmpty>{empty}</CommandEmpty>
        )}
        {found.map((g) => (
          <CommandGroup key={g.heading} heading={g.heading}>
            {g.people.map((p) => (
              <CommandItem key={p.id} value={p.id} onSelect={() => onPick(p.id)} className="cursor-pointer py-1">
                <Check className={cn(p.id !== openId && 'opacity-0')} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">
                  {p.name}
                  {p.id === openId && <span className="sr-only"> (open now)</span>}
                </span>
                {newTab(p)}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}
