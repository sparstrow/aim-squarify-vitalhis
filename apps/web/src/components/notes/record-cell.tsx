import { CalendarDays, MapPin, Stethoscope, UserCog, UserRound, type LucideIcon } from 'lucide-react';
import type { NoteEntityType, NoteSession, NoteWithEntity } from '@vitalhis/shared';
import { formatDate, formatTime } from '@/lib/format';

export const NOTE_ENTITY_ICONS: Record<NoteEntityType, LucideIcon> = {
  client: UserRound,
  staff: UserCog,
  location: MapPin,
  service: Stethoscope,
  appointment: CalendarDays,
};

/** "OT · Sam Okafor": what tells an appointment from the client's others, besides its time. */
export const sessionDetail = (s: NoteSession) => [s.serviceName, s.staffName].filter(Boolean).join(' · ');

/** The record a note is on. An appointment shows its client, then when it is and what for. */
export function NoteRecordCell({ entity }: { entity: NoteWithEntity['entity'] }) {
  const Icon = NOTE_ENTITY_ICONS[entity.type];
  const s = entity.session;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0">
        <span className="block truncate">{entity.name}</span>
        {s && (
          <span className="block text-xs font-normal text-muted-foreground">
            <span className="block truncate tabular-nums">
              {formatDate(s.startAt)} · {formatTime(s.startAt)}
            </span>
            <span className="block truncate" title={sessionDetail(s)}>
              {sessionDetail(s)}
            </span>
            {s.deleted && <span className="block text-destructive">Appointment deleted</span>}
          </span>
        )}
      </span>
    </span>
  );
}
