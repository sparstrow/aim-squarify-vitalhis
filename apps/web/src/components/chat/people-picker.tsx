import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Search } from 'lucide-react';
import type { ChatPerson } from '@vitalhis/shared';
import { ErrorState } from '@/components/states';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { chatPeopleQuery } from '@/lib/chat';
import { cn } from '@/lib/utils';
import { ChatAvatar } from './chat-avatar';

/** Everyone in the clinic one can write to, with search. `picked` turns it into a multiple choice. */
export function PeoplePicker({ onPick, picked, exclude = [], autoFocus }: { onPick: (p: ChatPerson) => void; picked?: ChatPerson[]; exclude?: string[]; autoFocus?: boolean }) {
  const [search, setSearch] = useState('');
  const query = useQuery(chatPeopleQuery);
  const q = search.trim().toLowerCase();
  const people = (query.data?.people ?? []).filter((p) => !exclude.includes(p.id) && p.name.toLowerCase().includes(q));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search people" aria-label="Search people" className="pl-8" autoComplete="off" autoFocus={autoFocus} />
      </div>
      <div className="min-h-48 flex-1 overflow-y-auto">
        {query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
        ) : query.isPending ? (
          Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="mb-2 h-11 w-full" />)
        ) : people.length ? (
          <ul>
            {people.map((p) => {
              const on = picked?.some((x) => x.id === p.id);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-pressed={picked ? !!on : undefined}
                    onClick={() => onPick(p)}
                    className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <ChatAvatar name={p.name} className="size-9" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
                    {picked && (
                      <span className={cn('flex size-5 items-center justify-center rounded-full border', on && 'border-primary bg-primary text-primary-foreground')} aria-hidden="true">
                        {on && <Check className="size-3.5" />}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">{q ? 'No one matches.' : 'There’s no one else to add. People appear here once they have an account.'}</p>
        )}
      </div>
    </div>
  );
}
