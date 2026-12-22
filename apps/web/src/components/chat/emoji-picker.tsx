import { memo, useDeferredValue, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Car, Clock, Dog, Flag, Hand, Hash, Lightbulb, Pizza, Search, Smile, Trophy, type LucideIcon } from 'lucide-react';
import { ErrorState } from '@/components/states';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/** The emoji, its name, and other words that find it. */
type Emoji = [string, string, string];
interface EmojiGroup {
  name: string;
  emojis: Emoji[];
}
const NO_GROUPS: EmojiGroup[] = [];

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
  const data = query.data;
  const words = search.trim().toLowerCase();

  const groups = useMemo((): EmojiGroup[] => {
    const all = data ?? NO_GROUPS;
    if (words) return [{ name: 'Found', emojis: find(all, words) }];
    if (!recent.length || !data) return all;
    const byEmoji = new Map(all.flatMap((g) => g.emojis).map((e) => [e[0], e]));
    return [{ name: 'Recent', emojis: recent.flatMap((e) => (byEmoji.has(e) ? [byEmoji.get(e)!] : [])) }, ...all];
  }, [data, recent, words]);
  // The grid follows when there's time, so typing and opening stay quick.
  const drawn = useDeferredValue(groups, NO_GROUPS);

  const pick = (emoji: string) => {
    localStorage.setItem(RECENT_KEY, JSON.stringify([emoji, ...loadRecent().filter((e) => e !== emoji)].slice(0, RECENT_MAX)));
    onPick(emoji);
  };
  const onPickNow = useRef(pick);
  onPickNow.current = pick;
  const [pickLater] = useState(() => (emoji: string) => onPickNow.current(emoji));
  // Arrow keys move between the emoji, so Tab doesn't have to go through all of them.
  const onKeyDown = (e: KeyboardEvent) => {
    const here = document.activeElement as HTMLElement;
    const section = here.closest('section');
    if (!section || !(e.key in STEPS)) return;
    e.preventDefault();
    const list = emojiIn(section);
    const at = list.indexOf(here as HTMLButtonElement);
    const to = at + STEPS[e.key]!;
    if (list[to]) return list[to].focus();
    // Past the end of a group: the same column in the next one.
    const next = emojiIn(to < 0 ? section.previousElementSibling : section.nextElementSibling);
    if (next.length) {
      const column = at % COLUMNS;
      const lastRow = Math.floor((next.length - 1) / COLUMNS) * COLUMNS;
      const target = e.key === 'ArrowDown' ? column : e.key === 'ArrowUp' ? lastRow + column : e.key === 'ArrowLeft' ? next.length - 1 : 0;
      next[Math.min(target, next.length - 1)]!.focus();
    } else if (to < 0) scroller.current?.parentElement?.querySelector('input')?.focus();
  };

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
              emojiIn(scroller.current?.querySelector('section') ?? null)[0]?.focus();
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
        ) : words && !groups[0]?.emojis.length ? (
          <p className="py-10 text-center text-sm text-muted-foreground">No emoji matches.</p>
        ) : (
          <Grid groups={drawn} onPick={pickLater} />
        )}
      </div>
    </div>
  );
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: COLUMNS, ArrowUp: -COLUMNS };
const emojiIn = (section: Element | null) => [...(section?.querySelectorAll<HTMLButtonElement>('button[data-emoji]') ?? [])];

/** Every word typed starts one of the emoji's words. Those named so come first. */
function find(all: EmojiGroup[], words: string): Emoji[] {
  const typed = words.split(/\s+/);
  const hits = all.flatMap((g) => g.emojis).filter(([, name, more]) => typed.every((w) => ` ${name} ${more}`.includes(` ${w}`)));
  return hits.sort((a, b) => Number(b[1].startsWith(words)) - Number(a[1].startsWith(words))).slice(0, FOUND_MAX);
}

const Grid = memo(function Grid({ groups, onPick }: { groups: EmojiGroup[]; onPick: (emoji: string) => void }) {
  return groups.map((g, gi) => (
    <section key={g.name} data-group={g.name} aria-label={g.name} className="[contain-intrinsic-size:auto_600px] [content-visibility:auto]">
      <h3 className="py-1.5 text-xs font-medium text-muted-foreground">{g.name}</h3>
      <div className="grid grid-cols-8">
        {g.emojis.map(([emoji, name], i) => (
          <button
            key={emoji}
            type="button"
            data-emoji
            tabIndex={gi === 0 && i === 0 ? 0 : -1}
            aria-label={name}
            title={name}
            onClick={() => onPick(emoji)}
            className="flex aspect-square items-center justify-center rounded-md text-2xl leading-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
          >
            {emoji}
          </button>
        ))}
      </div>
    </section>
  ));
});
