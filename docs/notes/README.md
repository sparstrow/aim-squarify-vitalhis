# Record notes

## Overview
Every **Client**, **Staff** member, **Location** and **Service** has an append-only **notes thread**. Many people add notes over time; each note is stamped with its author and date/time. **A note can never be edited or deleted, by anyone.** A wrong note is **marked invalid** once, with a short permanent reason; the original text stays, struck through, with who invalidated it, when and why.

- **Where:**
  - Client details pane and Client profile **Overview** tab;
  - Staff profile **Overview** tab (and staff details pane);
  - Location detail **Overview**;
  - Services page detail pane/panel;
  - **Notes page** (`/notes`, sidebar), listing every note on record types the user may see, with total and invalid counts, filters (search, record type, status All/Valid/Invalid, author, and a Filter menu for record, note words and date), every column sortable, and click-through to the record (clients open via `useOpenClientProfile()` so client ids never sit in URLs).
- On a record, invalid notes are hidden behind a "Show N invalid" / "Hide N invalid" toggle. A note can be marked invalid by its author or a user with `users.manage`.
- States: loading skeleton, empty ("No notes yet. The first one starts this record's history."), error with retry, and no-access (403).

## Data model (`apps/api/migrations/0046_notes.sql`)
- `notes`: `id` (uuid PK), `entity_type` (`'client' | 'staff' | 'location' | 'service'`), `entity_id` (uuid), `body` (non-empty, ≤2000), `author_user_id` (`users(id)`), `created_at`, `status` (`'valid' | 'invalid'`, default `'valid'`), `invalid_reason` (non-empty, ≤300, null when valid), `invalidated_by` (`users(id)`, null when valid), `invalidated_at` (null when valid), `updated_at`. Constraint `notes_invalid_complete` enforces that invalidation fields are all null when `valid` and all set when `invalid`.
- Indexes: `notes_entity_idx (entity_type, entity_id, created_at DESC)` and `notes_created_idx (created_at DESC)`.
- **Append-only trigger (`notes_append_only`):** `BEFORE UPDATE OR DELETE` forbids `DELETE`, and forbids any `UPDATE` except transitioning `status` from `'valid'` to `'invalid'` while leaving `id`, `entity_type`, `entity_id`, `body`, `author_user_id` and `created_at` unchanged. No `deleted_at` column: notes are never deleted.
- Shared (`packages/shared/src/notes.ts`): `NOTE_ENTITY_TYPES`, `NOTE_ENTITY_LABELS`, `NOTE_READ_PERMISSION`, `NOTE_INVALIDATE_ANY_PERMISSION` (`'users.manage'`), `NOTE_BODY_MAX` (2000), `NOTE_REASON_MAX` (300), `NOTE_STATUSES`, `noteSchema`, `notesResponseSchema`, `noteCreateSchema`, `noteInvalidateSchema`, `notesQuerySchema`, `notesQueryResponseSchema`.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/notes/:entityType/:entityId` | `NOTE_READ_PERMISSION[entityType]` | `{ notes: Note[] }`, newest first. 404 if the target record doesn't exist in the clinic. |
| POST | `/api/notes/:entityType/:entityId` | `NOTE_READ_PERMISSION[entityType]` | Body `{ body }`. 201 `{ notes }`. Adding a note needs only read access to that record. |
| POST | `/api/notes/:noteId/invalidate` | `NOTE_READ_PERMISSION[entityType]` + author or `users.manage` | Body `{ reason }`. Returns `{ notes }` for that note's record. 403 if neither author nor `users.manage`; 409 if already invalid. |
| POST | `/api/notes/query` | Any of the four read permissions | Body `notesQuerySchema` (`types`, `status`, `authorId`, `search`, `filter` (over `record`, `note`, `date`), `sort` (`record`, `type`, `note`, `addedBy`, `date`, `status`), `limit` default 200 / max 500; POST keeps search text out of URLs). Returns `{ notes, authors, counts: { total, invalid }, types }` filtered to readable record types. |

## Access & audit
- Notes on clients are **PHI**. Read/create permission per record type is `NOTE_READ_PERMISSION`: `client` → `clients.read`, `staff` → `staff.read`, `location` → `locations.read`, `service` → `services.read`. Invalidation requires the record type's read permission plus being the note's author or having `users.manage`.
- Error messages never echo input values; request bodies and note text are never logged.
- Audit events (ids and counts only, never note bodies or names):
  - `notes.viewed`: `entity_type` = record's type, `entity_id` = record id, metadata `{ count }`
  - `note.created`: `{ noteId, entityType }` (same transaction)
  - `note.invalidated`: `{ noteId, entityType }` (same transaction)
  - `notes.listed`: `{ count }`

## Notes
- Tests: `apps/api/test/notes.test.ts`.
- Kept in VitalHIS only; nothing is written to Clockify.
