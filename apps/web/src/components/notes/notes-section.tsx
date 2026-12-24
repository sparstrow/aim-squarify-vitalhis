import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Loader2, NotebookPen } from 'lucide-react';
import { toast } from 'sonner';
import {
  NOTE_BODY_MAX,
  NOTE_READ_PERMISSION,
  NOTE_REASON_MAX,
  noteCreateSchema,
  noteInvalidateSchema,
  type Note,
  type NoteEntityType,
  type NotesResponse,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { HelpTarget } from '@/components/help/help-target';
import { ErrorState } from '@/components/states';
import { ApiRequestError, api } from '@/lib/api';
import { formatDate, formatTime } from '@/lib/format';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { NOTES_HELP } from './help';

/**
 * Append-only notes thread on a client, staff member, location, service or appointment.
 * Notes are stamped with author + time and can never be edited or deleted — only marked invalid
 * once, with a permanent reason (by the author or a user with users.manage).
 */

export const notesKey = (entityType: NoteEntityType, entityId: string) => ['notes', entityType, entityId] as const;
/** Needs that record's read permission. */
export const notesQuery = (entityType: NoteEntityType, entityId: string) => ({
  queryKey: notesKey(entityType, entityId),
  queryFn: () => api<NotesResponse>(`/notes/${entityType}/${entityId}`),
  retry: (n: number, e: Error) => !(e instanceof ApiRequestError && (e.status === 403 || e.status === 404)) && n < 2,
});

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?';

const when = (iso: string) => `${formatDate(iso)} · ${formatTime(iso)}`;

export function NotesSection({ entityType, entityId, recordName }: { entityType: NoteEntityType; entityId: string; recordName: string }) {
  const allowed = useCan(NOTE_READ_PERMISSION[entityType]);
  const queryClient = useQueryClient();

  const [text, setText] = useState('');
  const [showInvalid, setShowInvalid] = useState(false);
  const [invalidating, setInvalidating] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const list = useQuery({ ...notesQuery(entityType, entityId), enabled: allowed && !!entityId });

  const applyUpdate = (next: NotesResponse) => {
    queryClient.setQueryData(notesKey(entityType, entityId), next);
    void queryClient.invalidateQueries({ queryKey: ['notes-query'] });
  };

  const addNote = useMutation({
    mutationFn: (body: string) => api<NotesResponse>(`/notes/${entityType}/${entityId}`, { method: 'POST', body: { body } }),
    onSuccess: (next) => {
      applyUpdate(next);
      setText('');
      toast.success('Note added');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const invalidateNote = useMutation({
    mutationFn: ({ noteId, reason: r }: { noteId: string; reason: string }) =>
      api<NotesResponse>(`/notes/${noteId}/invalidate`, { method: 'POST', body: { reason: r } }),
    onSuccess: (next) => {
      applyUpdate(next);
      setInvalidating(null);
      setReason('');
      toast.success('Note marked invalid');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!allowed) return null;
  if (list.isError && list.error instanceof ApiRequestError && list.error.status === 403) return null;

  const all = list.data?.notes ?? [];
  const invalidCount = all.filter((n) => n.status === 'invalid').length;
  const validCount = all.length - invalidCount;
  const visible = showInvalid ? all : all.filter((n) => n.status !== 'invalid');

  const bodyCheck = noteCreateSchema.safeParse({ body: text });
  const canSubmit = bodyCheck.success && !addNote.isPending;

  const submitAdd = () => {
    if (!bodyCheck.success || addNote.isPending) return;
    addNote.mutate(bodyCheck.data.body);
  };

  const submitInvalidate = (noteId: string) => {
    const check = noteInvalidateSchema.safeParse({ reason });
    if (!check.success || invalidateNote.isPending) return;
    invalidateNote.mutate({ noteId, reason: check.data.reason });
  };

  const headingId = `notes-${entityType}-${entityId}`;

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 id={headingId} className="flex items-center gap-2 text-sm font-medium">
            <NotebookPen className="size-4 text-primary" aria-hidden="true" />
            <HelpTarget help={NOTES_HELP.notesSection}>Notes</HelpTarget>
          </h3>
          {list.data && (
            <Badge variant="secondary" className="font-normal tabular-nums">
              {validCount}
            </Badge>
          )}
        </div>
        {invalidCount > 0 && (
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-muted-foreground"
              aria-pressed={showInvalid}
              onClick={() => setShowInvalid((v) => !v)}
            >
              {showInvalid ? `Hide ${invalidCount} invalid` : `Show ${invalidCount} invalid`}
            </Button>
            <HelpTarget help={NOTES_HELP.invalid} label="invalid notes">
              <span className="sr-only">Invalid notes</span>
            </HelpTarget>
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-start gap-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                submitAdd();
              }
            }}
            maxLength={NOTE_BODY_MAX}
            rows={2}
            placeholder="Add a note…"
            aria-label={`Add a note for ${recordName}`}
            disabled={addNote.isPending}
            className="min-h-10 flex-1 resize-y text-sm"
          />
          <Button
            type="button"
            size="sm"
            className="shrink-0"
            disabled={!canSubmit}
            title="Add note (Ctrl/Cmd+Enter)"
            onClick={submitAdd}
          >
            {addNote.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Add note
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Notes can’t be edited or deleted — only marked invalid, with a reason.</p>
      </div>

      {list.isError ? (
        <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading notes">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : all.length === 0 ? (
        <p className="text-sm text-muted-foreground">No notes yet. The first one starts this record’s history.</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">No valid notes — {invalidCount} marked invalid.</p>
      ) : (
        <ul className="divide-y rounded-md border text-sm" aria-label={`Notes for ${recordName}`}>
          {visible.map((n) => (
            <NoteItem
              key={n.id}
              note={n}
              invalidating={invalidating === n.id}
              reason={reason}
              onReasonChange={setReason}
              onStartInvalidate={() => {
                setInvalidating(n.id);
                setReason('');
              }}
              onCancelInvalidate={() => {
                setInvalidating(null);
                setReason('');
              }}
              onConfirmInvalidate={() => submitInvalidate(n.id)}
              pending={invalidateNote.isPending}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function NoteItem({
  note,
  invalidating,
  reason,
  onReasonChange,
  onStartInvalidate,
  onCancelInvalidate,
  onConfirmInvalidate,
  pending,
}: {
  note: Note;
  invalidating: boolean;
  reason: string;
  onReasonChange: (v: string) => void;
  onStartInvalidate: () => void;
  onCancelInvalidate: () => void;
  onConfirmInvalidate: () => void;
  pending: boolean;
}) {
  const invalid = note.status === 'invalid';
  const reasonValid = noteInvalidateSchema.safeParse({ reason }).success;

  return (
    <li className="px-3 py-2.5 animate-in fade-in-0 duration-(--dur-fast) ease-(--ease-decelerate)">
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={cn(
            'inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold',
            invalid ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary',
          )}
          aria-hidden="true"
        >
          {initials(note.author.name)}
        </span>
        <span className="min-w-0 truncate text-xs font-medium">{note.author.name}</span>
        <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">{when(note.createdAt)}</span>
        {invalid && (
          <Badge variant="outline" className="shrink-0 border-destructive/30 bg-destructive/10 px-1.5 py-0 text-[10px] font-medium text-destructive">
            Invalid
          </Badge>
        )}
        <span className="flex-1" />
        {note.canInvalidate && !invalid && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 shrink-0 text-muted-foreground transition-colors duration-(--dur-fast) hover:bg-destructive/10 hover:text-destructive"
            aria-label="Mark invalid"
            title="Mark invalid"
            onClick={onStartInvalidate}
          >
            <Ban className="size-3.5" aria-hidden="true" />
          </Button>
        )}
      </div>

      <p className={cn('mt-1.5 text-sm leading-relaxed break-words whitespace-pre-wrap', invalid && 'text-muted-foreground line-through')}>
        {note.body}
      </p>

      {invalid && note.invalid && (
        <p className="mt-2 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
          Marked invalid by {note.invalid.by.name} · {when(note.invalid.at)} — {note.invalid.reason}
        </p>
      )}

      {invalidating && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Input
            autoFocus
            value={reason}
            onChange={(e) => onReasonChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onConfirmInvalidate();
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                onCancelInvalidate();
              }
            }}
            maxLength={NOTE_REASON_MAX}
            placeholder="Why is this note invalid? (required, permanent)"
            aria-label="Reason this note is invalid"
            disabled={pending}
            className="h-8 min-w-44 flex-1 text-xs"
          />
          <Button type="button" variant="destructive" size="sm" className="h-8 text-xs" disabled={!reasonValid || pending} onClick={onConfirmInvalidate}>
            {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Mark invalid
          </Button>
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs" disabled={pending} onClick={onCancelInvalidate}>
            Cancel
          </Button>
          <HelpTarget help={NOTES_HELP.markInvalid} label="marking a note invalid">
            <span className="sr-only">About marking a note invalid</span>
          </HelpTarget>
        </div>
      )}
    </li>
  );
}
