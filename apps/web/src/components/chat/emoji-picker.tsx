import { useDeferredValue, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Car, Clock, Dog, Flag, Hand, Hash, Lightbulb, Pizza, Search, Smile, Trophy, type LucideIcon } from 'lucide-react';
import { ErrorState } from '@/components/states';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

interface EmojiGroup {
  name: string;
  /** The emoji, and the words that find it. */
  emojis: [string, string][];
}

const GROUP_ICONS: Record<string, LucideIcon> = {
  Recent: Clock,
  Smileys: Smile,
  People: Hand,
  'Animals & nature': Dog,
  'Food & drink': Pizza,
  'Travel & places': Car,
  Activities: Trophy,
  Objects: Lightbulb,
  Symbols: Hash,
  Flags: Flag,
};
const RECENT_KEY = 'vitalhis.emoji.recent';
const RECENT_MAX = 24;
const FOUND_MAX = 120;
const COLUMNS = 8;

function loadRecent(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

/** Every emoji, by group, with search. The list is its own file, fetched the first time it's opened. */
export function EmojiPicker({ onPick, autoFocus, className }: { onPick: (emoji: string) => void; autoFocus?: boolean; className?: string }) {
  const query = useQuery({ queryKey: ['emoji-data'], queryFn: async () => (await import('./emoji-data.json')).default as unknown as EmojiGroup[], staleTime: Infinity });
  const [search, setSearch] = useState('');
  const [recent] = useState(loadRecent);
  const scroller = useRef<HTMLDivElement>(null);
  const words = useDeferredValue(search.trim().toLowerCase());

  const groups = useMemo((): EmojiGroup[] => {
    const all = query.data ?? [];
    if (!words) return [...(recent.length ? [{ name: 'Recent', emojis: recent.map((e): [string, string] => [e, all.flatMap((g) => g.emojis).find(([x]) => x === e)?.[1] ?? '']) }] : []), ...all];
    // Every word typed starts one of the emoji's words; its own name counts first.
    const typed = words.split(/\s+/);
    const hits = all.flatMap((g) => g.emojis).filter(([, t]) => typed.every((w) => ` ${t}`.includes(` ${w}`)));
    hits.sort((a, b) => Number(b[1].startsWith(words)) - Number(a[1].startsWith(words)));
    return [{ name: 'Found', emojis: hits.slice(0, FOUND_MAX) }];
  }, [query.data, recent, words]);

  const pick = (emoji: string) => {
    localStorage.setItem(RECENT_KEY, JSON.stringify([emoji, ...loadRecent().filter((e) => e !== emoji)].slice(0, RECENT_MAX)));
    onPick(emoji);
  };
  const buttons = () => [...(scroller.current?.querySelectorAll<HTMLButtonElement>('button[data-emoji]') ?? [])];
  // Arrow keys move between the emoji, so Tab doesn't have to go through all of them.
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS }[e.key];
    if (!step) return;
    const list = buttons();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    if (at + step < 0) scroller.current?.parentElement?.querySelector('input')?.focus();
    else list[Math.min(at + step, list.length - 1)]?.focus();
  };

  let first = true;
  return (
    <div className={cn('flex h-80 min-h-0 flex-col gap-2', className)}>
      <div className="relative shrink-0">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              buttons()[0]?.focus();
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const hit = words && groups[0]?.emojis[0];
              if (hit) pick(hit[0]);
            }
          }}
          placeholder="Search emoji"
          aria-label="Search emoji"
          className="pl-8"
          autoComplete="off"
          autoFocus={autoFocus}
        />
      </div>
      {!words && query.data && (
        <div className="flex shrink-0 justify-between" role="group" aria-label="Emoji groups">
          {groups.map((g) => {
            const Icon = GROUP_ICONS[g.name] ?? Smile;
            return (
              <button
                key={g.name}
                type="button"
                title={g.name}
                aria-label={g.name}
                onClick={() => scroller.current?.querySelector(`[data-group="${CSS.escape(g.name)}"]`)?.scrollIntoView({ block: 'start' })}
                className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors duration-(--dur-fast) hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Icon className="size-4" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
      <div ref={scroller} onKeyDown={onKeyDown} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {query.isError ? (
          <ErrorState message="The emoji couldn’t be loaded." onRetry={() => void query.refetch()} />
        ) : query.isPending ? (
          <div className="grid grid-cols-8 gap-1" aria-label="Loading">
            {Array.from({ length: 40 }, (_, i) => (
              <Skeleton key={i} className="aspect-square rounded-md" />
            ))}
          </div>
        ) : groups.every((g) => !g.emojis.length) ? (
          <p className="py-10 text-center text-sm text-muted-foreground">No emoji matches.</p>
        ) : (
          groups.map((g) => (
            <section key={g.name} data-group={g.name} aria-label={g.name} className="[contain-intrinsic-size:auto_600px] [content-visibility:auto]">
              <h3 className="py-1.5 text-xs font-medium text-muted-foreground">{g.name}</h3>
              <div className="grid grid-cols-8">
                {g.emojis.map(([emoji, text]) => {
                  const tab = first ? 0 : -1;
                  first = false;
                  return (
                    <button
                      key={emoji}
                      type="button"
                      data-emoji
                      tabIndex={tab}
                      aria-label={text.split(' ').slice(0, 4).join(' ') || emoji}
                      onClick={() => pick(emoji)}
                      className="flex aspect-square items-center justify-center rounded-md text-2xl leading-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {emoji}
                    </button>
                  );
                })}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
