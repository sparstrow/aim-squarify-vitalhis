import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Copy, Eye, Lock, Pencil, Trash2, UserRound, Users } from 'lucide-react';
import { toast } from 'sonner';
import { dragTimes, weekDates, type AppointmentDetail, type CalendarSession, type DraftSession, type DraftWeek, type DragMode } from '@vitalhis/shared';
import { useAppMenu, type AppMenuItem } from '@/components/app-context-menu';
import { CreateForm } from '@/components/appointment-create';
import { detailQuery, EditForm, hhmmOf } from '@/components/appointment-panel';
import { DeleteSessionDialog } from '@/components/bulk-delete-dialog';
import { HelpTarget } from '@/components/help/help-target';
import { DraftSessionForm, draftWeekKey } from '@/components/schedule/draft-week';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { SidePane } from '@/components/side-pane';
import { ErrorState } from '@/components/states';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { sessionEnd } from '@/lib/calendar';
import { openClientProfileInNewTab } from '@/lib/client-profile';
import { toInputDate } from '@/lib/date-ranges';
import { formatTime } from '@/lib/format';
import { useCan } from '@/lib/session';

/**
 * Changing sessions on a calendar: drag one to another time or day, drag its edge to change how long
 * it is, or duplicate it. Nothing is saved by the calendar. The change shows where it would go, the
 * form opens beside it, and only the form's own Save writes it (with every check it already makes);
 * Cancel puts the calendar back as it was. A week's draft sessions work the same, with their own form.
 */

/** The id of the session shown where a change would put it. */
export const PREVIEW_ID = 'unsaved';

/** `staffId`: another therapist's column or row; null keeps the session's own. */
export interface EditTimes {
  start: Date;
  end: Date;
  staffId: string | null;
}
type Kind = 'change' | 'copy';
interface Editing {
  kind: Kind;
  id: string;
  session: CalendarSession | null;
  /** A draft session, and the week it is planned in. */
  draft?: { weekStart: string; session: DraftSession };
}
interface Shown {
  kind: Kind;
  session: CalendarSession;
  times: EditTimes;
}

const DRAG_AFTER_PX = 4;
const EDGE_PX = 40;
const SCROLL_PX = 8;
const same = (a: EditTimes, b: EditTimes) => a.start.getTime() === b.start.getTime() && a.end.getTime() === b.end.getTime() && a.staffId === b.staffId;
const timesOf = (s: CalendarSession): EditTimes => ({ start: new Date(s.startAt), end: sessionEnd(s), staffId: null });

/** Marks a column (with its hours) or a day cell as somewhere a session can be dropped. */
export const dropTarget = (day: Date, staffId?: string, hours?: { start: number; end: number; height: number }) => ({
  'data-drop-day': toInputDate(day),
  'data-drop-staff': staffId,
  'data-drop-hours': hours ? `${hours.start}:${hours.end}:${hours.height}` : undefined,
});
/** The hours of a column, and the pointer's place in them in minutes; null for a day cell. */
function hoursAt(el: HTMLElement, y: number) {
  const h = el.dataset.dropHours?.split(':').map(Number);
  if (!h) return null;
  const [start, end, height] = h as [number, number, number];
  return { from: start * 60, to: end * 60, minute: start * 60 + ((y - el.getBoundingClientRect().top) / height) * 60 };
}

/** `week`: the draft on screen, whose sessions can be changed too (until it's marked ready). */
export function useSessionEdit(week?: DraftWeek) {
  const queryClient = useQueryClient();
  const canEdit = useCan('appointments.edit');
  const canCreate = useCan('appointments.create');
  const canDelete = useCan('appointments.delete');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  /** The last drop, for the form to take over. */
  const [dropped, setDropped] = useState<EditTimes | null>(null);
  const [dragging, setDragging] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const dirty = useRef(false);
  const list = useRef<readonly CalendarSession[]>([]);
  const draftList = useRef<readonly CalendarSession[]>([]);
  const draftOf = (id: string) => week?.sessions.find((d) => d.id === id && !d.published);
  const draftsOpen = !!week?.week && week.week.status !== 'ready';
  /** The one whose details are open: still known after going to another week. */
  const opened = useRef<CalendarSession | null>(null);
  const latest = useRef({ editing, shown });
  latest.current = { editing, shown };
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);

  const start = (next: Editing, times: EditTimes | null) => {
    if (next.session?.draft) {
      const session = draftOf(next.id);
      // Published or removed in the meantime.
      if (!session) return cancel();
      next = { ...next, draft: { weekStart: week!.weekStart, session } };
    }
    dirty.current = !!times;
    setEditing(next);
    setDropped(times);
    setShown(next.session && (times || next.kind === 'copy') ? { kind: next.kind, session: next.session, times: times ?? timesOf(next.session) } : null);
  };
  const cancel = useCallback(() => {
    dirty.current = false;
    setEditing(null);
    setDropped(null);
    setShown(null);
  }, []);
  /** Saved: the change stays on screen until the calendar has loaded it. */
  const settle = useCallback(() => {
    const was = latest.current.shown;
    dirty.current = false;
    setEditing(null);
    setDropped(null);
    // The form has put the saved draft week in place already.
    if (was?.session.draft) return void window.setTimeout(() => setShown((s) => (s === was ? null : s)), 0);
    void queryClient.refetchQueries({ queryKey: ['calendar'], type: 'active' }, { cancelRefetch: false }).finally(() => setShown((s) => (s === was ? null : s)));
  }, [queryClient]);
  /** Before opening something else (`id`): asks about an unsaved change. False: stay. */
  const leave = useCallback(
    (id?: string) => {
      const now = latest.current.editing;
      opened.current = list.current.find((s) => s.id === id) ?? opened.current;
      if (id === PREVIEW_ID || (now && id === now.id)) return false;
      if (!now) return true;
      if (dirty.current && !window.confirm('Discard your unsaved changes?')) return false;
      cancel();
      return true;
    },
    [cancel],
  );
  // Publish, Discard and Undo stay in reach beside the form: they can take away the draft it is about.
  const lost = editing?.draft && week?.weekStart === editing.draft.weekStart && (!week.week || (editing.kind === 'change' && !draftOf(editing.id)));
  useEffect(() => {
    if (!lost) return;
    cancel();
    toast.info('This draft session was published or removed, so the form was closed.');
  }, [lost, cancel]);
  const find = (id: string) => [...list.current, ...draftList.current].find((s) => s.id === id) ?? (opened.current?.id === id ? opened.current : null);
  const edit = (id: string) => leave(id) && start({ kind: 'change', id, session: find(id) }, null);
  const duplicate = (id: string) => {
    const session = find(id);
    if (!session) return toast.info('Go to the week of this session first, then duplicate it.');
    if (leave(id)) start({ kind: 'copy', id, session }, null);
  };
  const remove = (id: string) => leave(id) && setRemoving(id);
  const removeDraft = async (id: string) => {
    if (!week || !leave(id) || !window.confirm('Remove this draft session from this week? A recurring session stays as it is.')) return;
    try {
      queryClient.setQueryData(draftWeekKey(week.weekStart), await api<DraftWeek>(`/schedule/weeks/${week.weekStart}/sessions/${id}?scope=week`, { method: 'DELETE' }));
      void queryClient.invalidateQueries({ queryKey: ['draft-weeks'] });
      toast.success('Removed from this week');
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  /** The form's times, so typing them moves the session on the calendar too. */
  const onTimes = useCallback((times: EditTimes) => {
    const now = latest.current.editing;
    if (!now?.session) return;
    const { kind, session } = now;
    setShown((was) => (kind === 'change' && same(times, timesOf(session)) ? null : was?.session === session && same(was.times, times) ? was : { kind, session, times }));
  }, []);

  /** Whether this one can be dragged (the server checks again when it's saved). */
  const movable = (s: CalendarSession) => s.id === PREVIEW_ID || (!s.unsaved && (s.draft ? draftsOpen : canEdit && !!s.endAt && !s.locked));

  const begin = (s: CalendarSession, mode: DragMode, e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || e.pointerType === 'touch' || !movable(s) || stopDrag.current) return;
    const before = latest.current.shown;
    const preview = s.id === PREVIEW_ID ? before : null;
    // Just saved and still loading: there is nothing to change yet.
    if (s.id === PREVIEW_ID && (!preview || !latest.current.editing)) return;
    const session = preview?.session ?? s;
    const kind = preview?.kind ?? 'change';
    const was = preview?.times ?? timesOf(s);
    const origin = e.currentTarget.closest<HTMLElement>('[data-drop-day]');
    if (!origin) return;
    const scroller = origin.closest<HTMLElement>('[data-drag-scroll]');
    const grabbed = hoursAt(origin, e.clientY)?.minute ?? 0;
    const from = { x: e.clientX, y: e.clientY };
    const at = { ...from };
    // Another therapist's column books it for them: the form needs these rights for that too.
    const anyStaff = kind === 'copy' || session.draft || (canCreate && canDelete && !session.timeOff && !!session.clientId && !!session.serviceName);
    // A draft session stays in its week.
    const days = session.draft && week ? weekDates(week.weekStart) : null;
    let target = origin;
    let times = was;
    let on = false;
    let frame = 0;

    const place = () => {
      const under = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('[data-drop-day]');
      if (under && scroller?.contains(under) && (!days || days.includes(under.dataset.dropDay!))) target = under;
      const hours = hoursAt(target, at.y);
      const next = dragTimes(was, mode, { day: target.dataset.dropDay!, moved: hours && hours.minute - grabbed, from: hours?.from ?? 0, to: hours?.to ?? 1440 });
      const staff = mode === 'move' && anyStaff ? target.dataset.dropStaff : undefined;
      const to: EditTimes = { ...next, staffId: staff ? (staff === session.staffId ? null : staff) : was.staffId };
      if (same(to, times)) return;
      times = to;
      setShown({ kind, session, times });
    };
    // Held near an edge it was moved towards: scroll that way.
    const scroll = () => {
      frame = requestAnimationFrame(scroll);
      if (!scroller) return;
      const box = scroller.getBoundingClientRect();
      const way = (p: number, start: number, lo: number, hi: number) => (p < lo + EDGE_PX && p < start - EDGE_PX / 2 ? -1 : p > hi - EDGE_PX && p > start + EDGE_PX / 2 ? 1 : 0);
      const dx = mode === 'move' ? way(at.x, from.x, box.left, box.right) : 0;
      const dy = way(at.y, from.y, box.top, box.bottom);
      if (!dx && !dy) return;
      scroller.scrollBy(dx * SCROLL_PX, dy * SCROLL_PX);
      place();
    };
    const stop = () => {
      stopDrag.current = null;
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', undo);
      window.removeEventListener('blur', undo);
      window.removeEventListener('keydown', onKey, true);
      document.body.style.removeProperty('cursor');
      document.body.style.removeProperty('user-select');
      if (on) setDragging(false);
    };
    const undo = () => {
      stop();
      if (on) setShown(before);
    };
    const onMove = (ev: PointerEvent) => {
      at.x = ev.clientX;
      at.y = ev.clientY;
      if (!on) {
        if (Math.hypot(at.x - from.x, at.y - from.y) < DRAG_AFTER_PX) return;
        const now = latest.current.editing;
        if (!preview && now && (now.id !== session.id || now.kind !== kind) && dirty.current) {
          stop();
          toast.info('Save or cancel the change you have open first.');
          return;
        }
        on = true;
        setDragging(true);
        document.body.style.cursor = mode === 'move' ? 'grabbing' : 'ns-resize';
        document.body.style.userSelect = 'none';
        frame = requestAnimationFrame(scroll);
      }
      place();
    };
    const onUp = () => {
      stop();
      if (!on) return;
      // Letting go isn't a click on what is under the pointer.
      const swallow = (ev: Event) => ev.stopPropagation();
      window.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      if (same(times, was)) return setShown(before);
      const now = latest.current.editing;
      if (now && now.id === session.id && now.kind === kind) {
        dirty.current = true;
        setDropped(times);
      } else start({ kind, id: session.id, session }, times);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      undo();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', undo);
    window.addEventListener('blur', undo);
    window.addEventListener('keydown', onKey, true);
    stopDrag.current = stop;
  };

  /** The sessions to show: these, with the unsaved change where it would go (when that is in the range). Draft sessions go through it apart. */
  const apply = useCallback(
    (sessions: CalendarSession[], from: Date, to: Date, staff: readonly { id: string; name: string }[] = [], drafts = false): CalendarSession[] => {
      (drafts ? draftList : list).current = sessions;
      if (!shown || !!shown.session.draft !== drafts) return sessions;
      const { kind, session, times } = shown;
      const next: CalendarSession = {
        ...session,
        // A copy is a new session: not cancelled, in a series or covering for someone.
        ...(kind === 'copy' ? { status: null, recurring: undefined, type: undefined, coveringFor: undefined, timeOff: undefined, insteadOf: undefined } : {}),
        // Its status and warnings were worked out for the old time: checked again when it's saved.
        ...(drafts ? { status: null, timeOff: undefined, warnings: undefined } : {}),
        ...(times.staffId ? { staffId: times.staffId, staffName: staff.find((s) => s.id === times.staffId)?.name ?? null } : {}),
        id: PREVIEW_ID,
        startAt: times.start.toISOString(),
        endAt: times.end.toISOString(),
        unsaved: 'new',
      };
      const rest = kind === 'change' ? sessions.map((s) => (s.id === session.id ? { ...s, unsaved: 'was' as const } : s)) : sessions;
      if (times.start < from || times.start >= to) return rest;
      return [...rest, next].sort((a, b) => a.startAt.localeCompare(b.startAt));
    },
    [shown],
  );

  return {
    editing,
    /** The card to mark: the one being changed (a copy is marked itself). */
    selected: editing?.kind === 'change' ? editing.id : undefined,
    dropped,
    dragging,
    removing,
    apply,
    movable,
    begin,
    edit: canEdit ? edit : undefined,
    duplicate: canCreate ? duplicate : undefined,
    remove: canDelete ? remove : undefined,
    /** The same for the draft sessions on screen; `open`: not in a week that's marked ready. */
    drafts: week && { open: draftsOpen, edit, duplicate, remove: removeDraft },
    closeRemoving: () => setRemoving(null),
    leave,
    cancel,
    settle,
    onTimes,
    onDirty: useCallback((d: boolean) => void (dirty.current = d), []),
  };
}
export type SessionEdit = ReturnType<typeof useSessionEdit>;

/** The calendar a session is on; null where sessions can only be opened (the usual week). */
export const SessionEditContext = createContext<SessionEdit | null>(null);
export const useCalendarEdit = () => useContext(SessionEditContext);

// ─── Right-click ───

/** The right-click menu of a session card. */
export function useSessionMenu() {
  const openMenu = useAppMenu();
  const edit = useCalendarEdit();
  const seesClients = useCan('clients.read');
  const seesStaff = useCan('staff.read');
  return (e: MouseEvent, s: CalendarSession, onOpen: (id: string) => void) => {
    // The one being changed has its form open already.
    if (s.unsaved) return;
    const can = s.draft ? edit?.drafts : edit;
    const locked = s.draft ? !edit?.drafts?.open : !!s.locked;
    const why = !locked ? '' : s.draft ? ' (week marked ready)' : ' (locked in Clockify)';
    const profiles: AppMenuItem[] = [];
    if (seesClients && s.clientId) profiles.push({ label: 'Open client profile', icon: Users, onSelect: () => openClientProfileInNewTab(s.clientId!) });
    if (seesStaff && s.staffId) profiles.push({ label: 'Open therapist profile', icon: UserRound, onSelect: () => void window.open(`/staff/${s.staffId}`, '_blank', 'noopener') });
    openMenu(e, {
      title: [formatTime(s.startAt), s.clientName ?? 'No client'].join(' · '),
      groups: [
        [
          { label: 'Open details', icon: Eye, onSelect: () => onOpen(s.id) },
          // A draft opens in its form: there is nothing else to edit.
          ...(can?.edit && !s.draft ? [{ label: `Edit${why}`, icon: Pencil, onSelect: () => can.edit!(s.id), disabled: locked }] : []),
          ...(can?.duplicate ? [{ label: s.draft ? `Duplicate${why}` : 'Duplicate', icon: Copy, onSelect: () => can.duplicate!(s.id), disabled: !!s.draft && locked }] : []),
        ],
        profiles,
        can?.remove ? [{ label: `${s.draft ? 'Remove' : 'Delete'}${why}`, icon: Trash2, onSelect: () => void can.remove!(s.id), disabled: locked, destructive: true }] : [],
      ],
    });
  };
}

/** The right-click menu of an empty time or day: book there, then the general actions. */
export function useSlotMenu() {
  const openMenu = useAppMenu();
  return (e: MouseEvent, label: string, onSelect: () => void) => openMenu(e, { groups: [[{ label, icon: CalendarPlus, onSelect }]], general: true });
}

// ─── The form beside the calendar ───

/** What a copy starts from. A cancelled or holiday session's billing isn't copied: it says nothing about a new one. */
const copyDefaults = (a: AppointmentDetail, s: CalendarSession, times: EditTimes) => ({
  staffId: times.staffId ?? s.staffId ?? undefined,
  clientId: a.projectId ?? undefined,
  serviceId: a.taskId ?? undefined,
  date: toInputDate(times.start),
  startTime: hhmmOf(times.start),
  durationMinutes: Math.max(1, Math.round((times.end.getTime() - times.start.getTime()) / 60_000)),
  location: a.location ?? undefined,
  room: a.room ?? undefined,
  tagIds: a.tagIds,
  billable: a.billable !== null && !a.timeOff && (a.status === null || a.status.kind === 'scheduled' || a.status.kind === 'completed') ? a.billable : undefined,
  copyOf: { start: s.startAt, staffId: s.staffId },
});

/** Edit or Duplicate beside the calendar, so the session can still be dragged while it's open. */
export function SessionEditPane(props: { edit: SessionEdit; onReplaced: (oldId: string) => void }) {
  return props.edit.editing!.draft ? <DraftEditPane edit={props.edit} /> : <BookedEditPane {...props} />;
}

function DraftEditPane({ edit }: { edit: SessionEdit }) {
  const { kind, draft } = edit.editing!;
  const copy = kind === 'copy';
  return (
    <SidePane
      label={copy ? 'Duplicate draft session' : 'Draft session'}
      icon={copy ? <Copy /> : <CalendarPlus />}
      title={<HelpTarget help={SCHEDULE_HELP.draftSession}>{copy ? 'Duplicate draft session' : 'Draft session'}</HelpTarget>}
      description={copy ? 'Drag the copy to its new time, then add it' : 'Not saved until you click Save'}
      onClose={() => edit.leave()}
      className="lg:w-[25rem]"
      fill
    >
      <DraftSessionForm
        weekStart={draft!.weekStart}
        source={draft!.session}
        copy={copy}
        moved={edit.dropped}
        onTimes={edit.onTimes}
        onDirty={edit.onDirty}
        onDone={(saved) => (saved ? edit.settle() : edit.cancel())}
      />
    </SidePane>
  );
}

function BookedEditPane({ edit, onReplaced }: { edit: SessionEdit; onReplaced: (oldId: string) => void }) {
  const { kind, id, session } = edit.editing!;
  const detail = useQuery(detailQuery(id));
  const a = detail.data;
  const copy = kind === 'copy';
  // Worked out once, from the drop that opened the form: later ones reach it through `dropped`.
  const defaults = useMemo(() => (a && session && copy ? copyDefaults(a, session, edit.dropped ?? timesOf(session)) : null), [a?.id, session, copy]); // eslint-disable-line react-hooks/exhaustive-deps
  const locked = !copy && a?.locked;
  return (
    <SidePane
      label={copy ? 'Duplicate session' : 'Edit appointment'}
      icon={copy ? <Copy /> : <Pencil />}
      title={copy ? 'Duplicate session' : 'Edit appointment'}
      description={copy ? 'Drag the copy to its new time, then book it' : 'Not saved until you click Save changes'}
      onClose={() => edit.leave()}
      className="lg:w-[25rem]"
      fill
    >
      {detail.isError ? (
        <div className="p-4">
          <ErrorState message={detail.error.message} onRetry={() => void detail.refetch()} />
        </div>
      ) : !a ? (
        <div className="space-y-4 px-4" role="status" aria-label="Loading the session">
          <Skeleton className="h-28 w-full" />
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : locked ? (
        <div className="space-y-3 px-4">
          <Alert>
            <Lock aria-hidden="true" />
            <AlertTitle>Locked in Clockify</AlertTitle>
            <AlertDescription>This session is approved or in a locked period, so it can’t be changed.</AlertDescription>
          </Alert>
          <Button variant="outline" onClick={edit.cancel}>
            Close
          </Button>
        </div>
      ) : defaults ? (
        <CreateForm key={id} defaults={defaults} moved={edit.dropped} onTimes={edit.onTimes} onDirty={edit.onDirty} onDone={(booked) => (booked ? edit.settle() : edit.cancel())} />
      ) : (
        <EditForm
          key={id}
          a={a}
          moved={edit.dropped}
          onTimes={edit.onTimes}
          onDirty={edit.onDirty}
          onDone={(saved) => {
            if (!saved) return edit.cancel();
            if (saved.id !== id) onReplaced(id);
            edit.settle();
          }}
        />
      )}
    </SidePane>
  );
}

/** Delete from the right-click menu: the same question as in the details. */
export function RemoveSession({ id, onClose }: { id: string; onClose: (deleted: boolean) => void }) {
  const detail = useQuery(detailQuery(id));
  const failed = detail.isError;
  useEffect(() => {
    if (!failed) return;
    toast.error('The session could not be loaded.');
    onClose(false);
  }, [failed, onClose]);
  return detail.data ? <DeleteSessionDialog a={detail.data} open onClose={onClose} /> : null;
}
