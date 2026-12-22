import { useDeferredValue, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { CHAT_RECORD_LABELS, CHAT_RECORD_PERMISSION, CHAT_RECORD_TYPES, allowedTo, type ChatRecord, type ChatRecordResults, type ChatRecordType } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { toInputDate } from '@/lib/date-ranges';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { focusSearch } from './focus-search';
import { CHAT_HELP } from './help';
import { RECORD_ICONS, RecordCard } from './record-card';

/** The kinds of record this person can share. */
export function useShareTypes(): ChatRecordType[] {
  const permissions = useSession().data?.user.permissions ?? [];
  return CHAT_RECORD_TYPES.filter((t) => allowedTo(permissions, CHAT_RECORD_PERMISSION[t]));
}

/** Find an appointment, client or staff member to put in a message. */
export function RecordPicker({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (r: ChatRecord) => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-lg" onOpenAutoFocus={focusSearch}>
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={CHAT_HELP.recordType}>Share a record</HelpTarget>
          </DialogTitle>
          <DialogDescription>Pick exactly which one you mean. It’s added to your message as a card.</DialogDescription>
        </DialogHeader>
        {open && <PickerBody onPick={onPick} />}
      </DialogContent>
    </Dialog>
  );
}

function PickerBody({ onPick }: { onPick: (r: ChatRecord) => void }) {
  const types = useShareTypes();
  const [type, setType] = useState<ChatRecordType>(types[0]!);
  const [date, setDate] = useState(() => toInputDate(new Date()));
  const [search, setSearch] = useState('');
  const words = useDeferredValue(search.trim());
  const query = useQuery({
    queryKey: ['chats', 'records', type, type === 'appointment' ? date : null, words],
    queryFn: () => api<ChatRecordResults>('/chats/records/search', { method: 'POST', body: { type, search: words, ...(type === 'appointment' ? { date } : {}) } }),
    enabled: type !== 'appointment' || !!date,
    placeholderData: (prev, q) => (q?.queryKey[2] === type ? keepPreviousData(prev) : undefined),
  });
  const records = query.data?.records ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="grid auto-cols-fr grid-flow-col gap-2" role="group" aria-label="What to share">
        {types.map((t) => {
          const Icon = RECORD_ICONS[t];
          return (
            <Button key={t} type="button" variant={t === type ? 'default' : 'outline'} aria-pressed={t === type} onClick={() => setType(t)} className="min-w-0 px-2 has-[>svg]:px-2 max-sm:text-xs">
              <Icon className="max-sm:hidden" aria-hidden="true" />
              {t === 'staff' ? 'Staff' : CHAT_RECORD_LABELS[t]}
            </Button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {type === 'appointment' && (
          <div className="space-y-1.5">
            <Label htmlFor="chat-record-date">
              <HelpTarget help={CHAT_HELP.recordDate}>Date</HelpTarget>
            </Label>
            <Input id="chat-record-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
          </div>
        )}
        <div className="relative min-w-44 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={type === 'appointment' ? 'Client, therapist, service or location' : 'Search by name'}
            aria-label="Search"
            className="pl-8"
            autoComplete="off"
          />
        </div>
      </div>
      <div className={cn('min-h-52 flex-1 space-y-2 overflow-y-auto transition-opacity duration-(--dur-fast)', query.isPlaceholderData && 'opacity-60')}>
        {query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
        ) : query.isPending ? (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-16 w-full" />)
        ) : records.length ? (
          records.map((r) => <RecordCard key={r.id} record={r} onOpen={onPick} />)
        ) : (
          <p className="py-10 text-center text-sm text-muted-foreground">{type === 'appointment' && !words ? 'No appointments on this day.' : 'Nothing matches. Try another name' + (type === 'appointment' ? ' or date.' : '.')}</p>
        )}
      </div>
    </div>
  );
}
