# Field changes

## Overview
**Settings → Organization → Audit log → Field changes**: one row for each field that was added, changed or removed, with the date and time, user, record type, record key, type of change, old value and new value. **Search by record key** (or a click on a key) lists every change to one record.

The **Events** view beside it is the audit log as before: who did what, ids and counts only.

## Data model
`record_changes` (migration `0112`): `changed_at`, `actor_email`, `source`, `table_name`, `record_key`, `keys`, `change_type`, `field`, `old_value`, `new_value`. Append-only.

- Written by a trigger (`record_field_changes`) on every table people's changes land in, so a save can't skip it. A test fails when a new table has neither a trigger nor a place in its skip list.
- `record_key` is the row's primary key. `keys` adds the ids of what the row belongs to (client, therapist, program, invoice, ...), so a client's id also finds their contacts, services, goals and sessions.
- Not kept: notes, session and invoice descriptions, invalid-note reasons and password hashes (the row says `(not kept)`), and token or key hashes, raw Clockify data and counters (not logged at all).
- Who: the API names the signed-in user on each transaction (`withTransaction`). The Clockify sync and scheduled jobs name themselves. A change made outside a transaction, or from the command line, reads as System.
- Values start on the day the migration runs. Earlier changes were never stored.

## API
`POST /api/record-changes/query`: `{ filter?, page, limit, upTo? }`. Filters: `key`, `when`, `user`, `record`, `field`, `type`. Newest first.

## Access & audit
`audit.read` and `settings.access`, as for the Audit log. Values also need the record's own permission (`clients.read`, `appointments.read`, ...), money needs `billing.read` and billable needs `billing.status`; otherwise the row reads `(no access)`. API keys are refused, so the assistant can't read values. Each read is audited (`audit.viewed` on `record_changes`, filter names only).

## Notes
- The table holds names, contact details and dates of birth, unlike `audit_log`. It's in the same database and backups as the records themselves, and like them it can't be trimmed from the app.
- Changes are not in the Excel export.
