import { MessageSquare, X } from 'lucide-react';
import { PREFERRED_NOTE_MAX } from '@vitalhis/shared';
import { Combobox } from '@/components/appointment-panel';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface ServiceTherapist {
  staffId: string;
  name: string;
  note: string | null;
}

/**
 * The therapists a client has for one service: a chip each (click one to edit its team note), a cross
 * to take one off, and a search to add another. `options` are those who can still be added.
 */
export function ServiceTherapists({
  id,
  service,
  therapists,
  options,
  disabled,
  onAdd,
  onRemove,
  onNote,
}: {
  id: string;
  service: string;
  therapists: ServiceTherapist[];
  options: { id: string; name: string }[];
  disabled?: boolean;
  onAdd: (staffId: string) => void;
  onRemove: (staffId: string) => void;
  onNote: (staffId: string, note: string | null) => void;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      {therapists.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {therapists.map((t) => (
            <li key={t.staffId} className="flex items-center rounded-md border py-0.5 pr-0.5 pl-2 text-xs">
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    disabled={disabled}
                    className={cn('flex items-center gap-1 rounded-sm hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', t.note && 'font-medium')}
                    title={t.note ?? 'Add a team note'}
                    aria-label={`${t.name}: team note for ${service}`}
                  >
                    {t.name}
                    {t.note && <MessageSquare className="size-3 text-muted-foreground" aria-hidden="true" />}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-64 space-y-2" align="start">
                  <Label htmlFor={`${id}-note-${t.staffId}`} className="text-xs">
                    Note for the team
                  </Label>
                  <Input
                    id={`${id}-note-${t.staffId}`}
                    value={t.note ?? ''}
                    maxLength={PREFERRED_NOTE_MAX}
                    placeholder="e.g. Works well with this child"
                    onChange={(e) => onNote(t.staffId, e.target.value || null)}
                  />
                  <p className="text-xs text-muted-foreground">For the team. Never clinical details.</p>
                </PopoverContent>
              </Popover>
              <button
                type="button"
                disabled={disabled}
                className="ml-0.5 flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                aria-label={`Take ${t.name} off ${service}`}
                onClick={() => onRemove(t.staffId)}
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Combobox
        id={id}
        value=""
        options={options}
        placeholder={therapists.length ? 'Add another' : 'Add a therapist'}
        onChange={onAdd}
        disabled={disabled || options.length === 0}
      />
    </div>
  );
}
