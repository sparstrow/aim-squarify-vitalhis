import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  NOTE_BODY_MAX,
  NOTE_ENTITY_LABELS,
  noteCreateSchema,
  type NoteEntityType,
  type NoteRecord,
  type NoteRecordsResponse,
  type NotesResponse,
} from '@vitalhis/shared';
import { Combobox } from '@/components/appointment-panel';
import { HelpTarget } from '@/components/help/help-target';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { toInputDate } from '@/lib/date-ranges';
import { formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { NOTES_HELP } from './help';
import { notesKey } from './notes-section';
import { NOTE_ENTITY_ICONS, sessionDetail } from './record-cell';

const PICK: Record<NoteEntityType, string> = {
  client: 'Pick a client',
  staff: 'Pick a staff member',
  location: 'Pick a location',
  service: 'Pick a service',
  appointment: 'Pick an appointment',
};

/** An appointment reads "9:00 AM · Client", with its service and therapist after it; all of it is searchable. */
const optionName = (r: NoteRecord) => (r.session ? [formatTime(r.session.startAt), r.name, sessionDetail(r.session)].filter(Boolean).join(' · ') : r.name);

/** Notes page: write a note on any record, picking its type first. `types` are the ones the user can read. */
export function AddNoteDialog({ open, onClose, types, initialType }: { open: boolean; onClose: () => void; types: NoteEntityType[]; initialType: NoteEntityType }) {
  const [hasText, setHasText] = useState(false);
  const close = () => {
    if (hasText && !window.confirm('Discard this note?')) return;
    setHasText(false);
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={NOTES_HELP.addNote}>Add a note</HelpTarget>
          </DialogTitle>
          <DialogDescription>Notes can’t be edited or deleted — only marked invalid, with a reason.</DialogDescription>
        </DialogHeader>
        {open && (
          <AddNoteForm
            types={types}
            initialType={initialType}
            onText={(text) => setHasText(!!text.trim())}
            onCancel={close}
            onAdded={() => {
              setHasText(false);
              onClose();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddNoteForm({
  types,
  initialType,
  onText,
  onCancel,
  onAdded,
}: {
  types: NoteEntityType[];
  initialType: NoteEntityType;
  onText: (text: string) => void;
  onCancel: () => void;
  onAdded: () => void;
}) {
  const ids = useId();
  const queryClient = useQueryClient();
  const [type, setType] = useState(initialType);
  const [date, setDate] = useState(() => toInputDate(new Date()));
  const [recordId, setRecordId] = useState('');
  const [text, setText] = useState('');
  const byDay = type === 'appointment';

  const list = useQuery({
    queryKey: ['notes-records', type, byDay ? date : null],
    queryFn: () => api<NoteRecordsResponse>(`/notes/records/${type}${byDay ? `?date=${date}` : ''}`),
    enabled: !byDay || !!date,
  });
  const records = list.data?.records ?? [];

  const add = useMutation({
    mutationFn: (body: string) => api<NotesResponse>(`/notes/${type}/${recordId}`, { method: 'POST', body: { body } }),
    onSuccess: (next) => {
      queryClient.setQueryData(notesKey(type, recordId), next);
      void queryClient.invalidateQueries({ queryKey: ['notes-query'] });
      toast.success('Note added');
      onAdded();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const check = noteCreateSchema.safeParse({ body: text });
  const canSave = !!recordId && check.success && !add.isPending;
  const save = () => {
    if (canSave && check.success) add.mutate(check.data.body);
  };

  return (
    <>
      <div className="min-w-0 space-y-4">
        <div className="space-y-1.5">
          <HelpTarget help={NOTES_HELP.addType} label="Type">
            <span id={`${ids}-type`} className="text-sm font-medium">
              Type
            </span>
          </HelpTarget>
          <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={`${ids}-type`}>
            {types.map((t) => {
              const Icon = NOTE_ENTITY_ICONS[t];
              const active = t === type;
              return (
                <Button
                  key={t}
                  type="button"
                  size="sm"
                  variant={active ? 'secondary' : 'outline'}
                  className={cn('h-8 gap-1.5 rounded-full px-3 text-xs', active && 'border border-primary/30 bg-primary/10 text-primary hover:bg-primary/15')}
                  aria-pressed={active}
                  disabled={add.isPending}
                  onClick={() => {
                    if (active) return;
                    setType(t);
                    setRecordId('');
                  }}
                >
                  <Icon className="size-3.5" aria-hidden="true" />
                  {NOTE_ENTITY_LABELS[t]}
                </Button>
              );
            })}
          </div>
        </div>

        {byDay && (
          <div className="space-y-1.5">
            <div>
              <HelpTarget help={NOTES_HELP.addDate} label="Date">
                <Label htmlFor={`${ids}-date`}>Date</Label>
              </HelpTarget>
            </div>
            <Input
              id={`${ids}-date`}
              type="date"
              className="w-44"
              value={date}
              disabled={add.isPending}
              onChange={(e) => {
                setDate(e.target.value);
                setRecordId('');
              }}
            />
          </div>
        )}

        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${ids}-record`}>{NOTE_ENTITY_LABELS[type]}</Label>
          {byDay && !date ? (
            <p className="text-sm text-muted-foreground">Pick a date to see its appointments.</p>
          ) : list.isError ? (
            <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />
          ) : list.isPending ? (
            <Skeleton className="h-9 w-full" aria-label="Loading" />
          ) : records.length === 0 ? (
            <p className="text-sm text-muted-foreground">{byDay ? 'No appointments on this day. Pick another date.' : 'Nothing to pick from yet.'}</p>
          ) : (
            <Combobox
              id={`${ids}-record`}
              value={recordId}
              options={records.map((r) => ({ id: r.id, name: optionName(r) }))}
              placeholder={PICK[type]}
              searchPlaceholder={byDay ? 'Search client, service or therapist…' : 'Search…'}
              onChange={setRecordId}
              disabled={add.isPending}
              className="min-w-0"
            />
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-text`}>Note</Label>
          <Textarea
            id={`${ids}-text`}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              onText(e.target.value);
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                save();
              }
            }}
            maxLength={NOTE_BODY_MAX}
            rows={4}
            placeholder="Write the note…"
            disabled={add.isPending}
            className="resize-y text-sm"
          />
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={add.isPending}>
          Cancel
        </Button>
        <Button type="button" onClick={save} disabled={!canSave} title="Add note (Ctrl/Cmd+Enter)">
          {add.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          Add note
        </Button>
      </DialogFooter>
    </>
  );
}
