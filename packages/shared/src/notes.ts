import { z } from 'zod';
import type { Permission } from './rbac.ts';
import { filterTreeSchema, type FilterTree } from './table-filter.ts';

/**
 * Record notes: an append-only thread on clients, staff, locations, services and appointments. Each note is
 * stamped with its author and time and can never be edited or deleted; a wrong note is marked
 * invalid once, with a permanent reason (by its author or someone who manages users).
 */
export const NOTE_ENTITY_TYPES = ['client', 'staff', 'location', 'service', 'appointment'] as const;
export type NoteEntityType = (typeof NOTE_ENTITY_TYPES)[number];
export const NOTE_ENTITY_LABELS: Record<NoteEntityType, string> = { client: 'Client', staff: 'Staff', location: 'Location', service: 'Service', appointment: 'Appointment' };
/**
 * Seeing a record's notes, and adding one, needs only read access to that kind of record. For
 * appointments that means seeing all sessions: people who see only their own don't get the notes.
 */
export const NOTE_READ_PERMISSION: Record<NoteEntityType, Permission> = {
  client: 'clients.read',
  staff: 'staff.read',
  location: 'locations.read',
  service: 'services.read',
  appointment: 'appointments.read',
};
/** Besides a note's own author, who may mark any note invalid. */
export const NOTE_INVALIDATE_ANY_PERMISSION: Permission = 'users.manage';

export const NOTE_BODY_MAX = 2000;
export const NOTE_REASON_MAX = 300;
export const NOTE_STATUSES = ['valid', 'invalid'] as const;
export type NoteStatus = (typeof NOTE_STATUSES)[number];

const person = z.object({ id: z.string().uuid(), name: z.string() });

export const noteSchema = z.object({
  id: z.string().uuid(),
  entityType: z.enum(NOTE_ENTITY_TYPES),
  entityId: z.string().uuid(),
  body: z.string(),
  author: person,
  createdAt: z.string(),
  status: z.enum(NOTE_STATUSES),
  invalid: z.object({ reason: z.string(), by: person, at: z.string() }).nullable(),
  /** The signed-in user may mark this note invalid (their own, or they manage users). */
  canInvalidate: z.boolean(),
});
export type Note = z.infer<typeof noteSchema>;

export const notesResponseSchema = z.object({ notes: z.array(noteSchema) });
export type NotesResponse = z.infer<typeof notesResponseSchema>;

export const noteCreateSchema = z.object({
  body: z.string().trim().min(1, 'Write a note first.').max(NOTE_BODY_MAX, `Keep a note under ${NOTE_BODY_MAX} characters.`),
});
export type NoteCreate = z.infer<typeof noteCreateSchema>;

export const noteInvalidateSchema = z.object({
  reason: z.string().trim().min(1, 'Say why this note is invalid.').max(NOTE_REASON_MAX, `Keep the reason under ${NOTE_REASON_MAX} characters.`),
});
export type NoteInvalidate = z.infer<typeof noteInvalidateSchema>;

/** What tells one appointment from another: a note's record name is only the client's. */
const noteSessionSchema = z.object({ startAt: z.string(), serviceName: z.string().nullable(), staffName: z.string().nullable() });
export type NoteSession = z.infer<typeof noteSessionSchema>;

/** Records a note can be added to from the Notes page. Appointments are listed one clinic day at a time. */
export const noteRecordsQuerySchema = z.object({ date: z.iso.date().optional() });
export const noteRecordsResponseSchema = z.object({
  records: z.array(z.object({ id: z.string().uuid(), name: z.string(), session: noteSessionSchema.nullable() })),
});
export type NoteRecordsResponse = z.infer<typeof noteRecordsResponseSchema>;
export type NoteRecord = NoteRecordsResponse['records'][number];

/** Columns of the Notes page the Filter menu covers (type, status and author have their own controls). */
export const NOTE_FILTER_FIELDS = ['record', 'note', 'date'] as const;
export type NoteFilterField = (typeof NOTE_FILTER_FIELDS)[number];
export type NoteFilterTree = FilterTree<NoteFilterField>;
export const NOTE_SORT_KEYS = ['record', 'type', 'note', 'addedBy', 'date', 'status'] as const;
export type NoteSortKey = (typeof NOTE_SORT_KEYS)[number];

/** The Notes page. A POST body, so search and filter text never sit in a URL. */
export const notesQuerySchema = z.object({
  types: z.array(z.enum(NOTE_ENTITY_TYPES)).optional(),
  status: z.enum(['all', ...NOTE_STATUSES]).default('all'),
  authorId: z.string().uuid().nullable().optional(),
  search: z.string().trim().max(200).optional(),
  filter: filterTreeSchema(NOTE_FILTER_FIELDS).optional(),
  /** Newest first when not given. */
  sort: z.object({ key: z.enum(NOTE_SORT_KEYS), dir: z.enum(['asc', 'desc']) }).optional(),
  limit: z.number().int().min(1).max(500).default(200),
});
export type NotesQuery = z.input<typeof notesQuerySchema>;

export const notesQueryResponseSchema = z.object({
  notes: z.array(
    noteSchema.extend({
      entity: z.object({
        type: z.enum(NOTE_ENTITY_TYPES),
        id: z.string().uuid(),
        name: z.string(),
        /** Appointments only. `deleted`: no longer in Clockify, so it can't be opened; its notes stay. */
        session: noteSessionSchema.extend({ deleted: z.boolean() }).nullable(),
      }),
    }),
  ),
  /** People who wrote notes the user can see, for the author filter. */
  authors: z.array(person),
  /** Over the types the user can see, before the other filters. */
  counts: z.object({ total: z.number().int(), invalid: z.number().int() }),
  /** The record types the user can see notes on. */
  types: z.array(z.enum(NOTE_ENTITY_TYPES)),
});
export type NotesQueryResponse = z.infer<typeof notesQueryResponseSchema>;
export type NoteWithEntity = NotesQueryResponse['notes'][number];
