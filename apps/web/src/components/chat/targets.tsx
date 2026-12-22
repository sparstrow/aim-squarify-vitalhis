import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Search } from 'lucide-react';
import type { ChatDetail } from '@vitalhis/shared';
import { ErrorState } from '@/components/states';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { chatListQuery, chatPeopleQuery } from '@/lib/chat';
import { cn } from '@/lib/utils';
import { ChatAvatar } from './chat-avatar';

/** Where something can be sent: a chat, or a person one hasn't written to yet. */
export interface Target {
  kind: 'chat' | 'person';
  id: string;
  name: string;
  group: boolean;
  /** A one-to-one chat's other person. */
  personId: string | null;
}
/** The same for a person whether or not there's a chat with them yet: one can start while this is open. */
export const targetKey = (t: Target) => t.personId ?? t.id;
export const sameTarget = (a: Target, b: Target) => targetKey(a) === targetKey(b);

/** The chat to send to, starting one with a person the first time. */
export const targetChatId = async (t: Target) => (t.kind === 'chat' ? t.id : (await api<ChatDetail>('/chats/direct', { method: 'POST', body: { userId: t.id } })).id);

/**
 * One's chats, then everyone else, with search. `multiple` shows ticks. Picking one of a kind that isn't on
 * screen any more is the caller's to clear (`onSearch`), so nothing goes to someone out of sight.
 */
export function TargetPicker({ id, selected, onToggle, onSearch, multiple = false }: { id: string; selected: Target[]; onToggle: (t: Target) => void; onSearch?: () => void; multiple?: boolean }) {
  const chats = useQuery(chatListQuery);
  const people = useQuery(chatPeopleQuery);
  const [search, setSearch] = useState('');
  const list = chats.data?.chats ?? [];
  const withChat = new Set(list.map((c) => c.personId));
  const q = search.trim().toLowerCase();
  const all: Target[] = [
    ...list.map((c): Target => ({ kind: 'chat', id: c.id, name: c.name, group: c.kind === 'group', personId: c.personId })),
    ...(people.data?.people ?? []).filter((p) => !withChat.has(p.id)).map((p): Target => ({ kind: 'person', id: p.id, name: p.name, group: false, personId: p.id })),
  ];
  const targets = all.filter((t) => t.name.toLowerCase().includes(q));
  const failed = chats.error ?? people.error;
  return (
    <>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          id={id}
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            onSearch?.();
          }}
          // Enter here would send the form.
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          placeholder="Search chats and people"
          className="pl-8"
          autoComplete="off"
        />
      </div>
      <div className="min-h-40 flex-1 overflow-y-auto">
        {failed ? (
          <ErrorState message={failed.message} onRetry={() => void Promise.all([chats.refetch(), people.refetch()])} />
        ) : chats.isPending || people.isPending ? (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="mb-2 h-11 w-full" />)
        ) : targets.length ? (
          targets.map((t) => {
            const on = selected.some((s) => sameTarget(s, t));
            return (
              <button
                key={targetKey(t)}
                type="button"
                aria-pressed={on}
                onClick={() => onToggle(t)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
                  on && 'bg-primary/10 hover:bg-primary/15',
                )}
              >
                <ChatAvatar name={t.name} group={t.group} className="size-9" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{t.name}</span>
                {multiple && (
                  <span className={cn('flex size-5 items-center justify-center rounded-full border transition-colors duration-(--dur-fast)', on && 'border-primary bg-primary text-primary-foreground')} aria-hidden="true">
                    {on && <Check className="size-3.5 animate-in zoom-in-50 duration-(--dur-fast)" />}
                  </span>
                )}
              </button>
            );
          })
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">{q ? 'No chat or person matches.' : 'There’s no one to message yet.'}</p>
        )}
      </div>
    </>
  );
}
