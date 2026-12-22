import { CalendarDays, ChevronRight, Lock, UserCog, UserRound, X, type LucideIcon } from 'lucide-react';
import { CHAT_RECORD_LABELS, type ChatRecord, type ChatRecordType } from '@vitalhis/shared';
import { formatDate, formatTimeRange } from '@/lib/format';
import { cn } from '@/lib/utils';

export const RECORD_ICONS: Record<ChatRecordType, LucideIcon> = { appointment: CalendarDays, client: UserRound, staff: UserCog };

/** One line for a record, for quotes and lists. */
export function recordLine(r: ChatRecord): string {
  if (r.view.access === 'none') return CHAT_RECORD_LABELS[r.type];
  const s = r.view.session;
  return s ? `${r.view.name} · ${formatDate(s.startAt)}, ${formatTimeRange(s.startAt, s.endAt)}` : r.view.name;
}

/**
 * A shared record, as it is now. Opens the record; someone who can't open it sees that and nothing else.
 * With `onRemove` it's one about to be sent, in the message box.
 */
export function RecordCard({ record, onOpen, onRemove, className }: { record: ChatRecord; onOpen?: (r: ChatRecord) => void; onRemove?: () => void; className?: string }) {
  const Icon = RECORD_ICONS[record.type];
  const box = cn('flex w-full min-w-0 items-start gap-3 rounded-lg border bg-card p-3 text-left text-card-foreground', className);
  if (record.view.access === 'none') {
    return (
      <div className={cn(box, 'border-dashed text-muted-foreground')}>
        <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span className="text-sm">
          <span className="block font-medium">{CHAT_RECORD_LABELS[record.type]}</span>
          You don’t have access to this.
        </span>
      </div>
    );
  }
  const { name, detail, session: s } = record.view;
  const off = s && (s.deleted || s.status?.cancelled);
  const body = (
    <>
      <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-md', off ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary')} aria-hidden="true">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1 text-sm">
        <span className="block truncate font-medium" title={name}>
          {name}
        </span>
        {s ? (
          <>
            <span className={cn('block tabular-nums', off && 'line-through')}>
              {formatDate(s.startAt)}, {formatTimeRange(s.startAt, s.endAt)}
            </span>
            <span className="block text-xs text-muted-foreground">{[s.serviceName, s.staffName, [s.location, s.room].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</span>
            {(s.deleted || s.status) && (
              <span className={cn('mt-1 inline-block rounded-full px-2 py-0.5 text-xs', off ? 'bg-destructive/10 text-destructive' : 'bg-foreground/8 text-muted-foreground')}>
                {s.deleted ? 'Deleted' : s.status!.label}
              </span>
            )}
          </>
        ) : (
          <span className="block text-xs text-muted-foreground">{[CHAT_RECORD_LABELS[record.type], detail].filter(Boolean).join(' · ')}</span>
        )}
      </span>
    </>
  );
  if (onOpen && !s?.deleted) {
    return (
      <button
        type="button"
        onClick={() => onOpen(record)}
        aria-label={`Open ${recordLine(record)}`}
        className={cn(box, 'transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none')}
      >
        {body}
        <ChevronRight className="mt-2.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    );
  }
  return (
    <div className={box}>
      {body}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className="-m-1 rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
