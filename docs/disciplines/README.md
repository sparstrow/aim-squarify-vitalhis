# Disciplines

## Overview
A **discipline** is a category for services, such as **ABA**, **Speech** and **OT**. It lets the services table be grouped and filtered by therapy area. Disciplines are kept in VitalHIS only; Clockify has no field for them and isn't changed.

On the **Services** page (`/services`):
- **Discipline column:** each service's discipline. With `services.edit` it's a select that saves on change, including **No discipline**. Without it, it's a badge.
- **Group by → Discipline:** one group per discipline in name order, with **No discipline** last.
- **Filter → Discipline:** is / is not, with counts per discipline and for "No discipline". It works in Advanced filters and saved views too.
- **Sorting:** sorting by the Discipline column sorts by name, and services without one go last.
- **Bulk edit:** **Edit services** sets the discipline, the type, or both for the selected services. Each field defaults to **Leave as is**.
- **Disciplines button** (page header, `services.edit` only): opens a dialog to add, rename and delete disciplines. Each row shows how many services use it.
  - Rename in place; it saves on Enter or when the field loses focus. Escape undoes the edit.
  - Delete asks first, and its services go back to "No discipline".
  - The dialog opens in the "New discipline" field, so typing can't rename an existing discipline by accident.

States: the Services page's loading, error, empty and no-access states cover the column, and the dialog shows "No disciplines yet" when the list is empty.

### Starting data (migration `0013`)
ABA, Speech and OT are created. Existing client services are assigned by name:
- **ABA:** names with "ABA". 8 services as of Dec 2026, such as ABA Direct, ABA Supervision, Assessment - ABA and the ABA cancellation fees.
- **Speech:** "Speech" or "SLP". 4 services.
- **OT:** "Occupational" or "OT". 5 services.

Names that mention two disciplines (such as "Cancellation Fee - OT/SLP"), internal services, and anything else (camps, clubs, Respite Care, Therapy Assistance, "Cancellation Fee - Supervision", OAP Assessment Letter, ...) start with no discipline. Set those by hand.

New services found by a later Clockify sync start with no discipline.

## Data model (`apps/api/migrations/0013_disciplines.sql`)
- `disciplines`: `id`, `name`, `created_by`, timestamps and `deleted_at`. Clinic-wide, not per workspace. Not PHI.
  - Names are unique case-insensitively among disciplines that aren't deleted, so a deleted name can be used again.
- `services.discipline_id`: nullable reference to `disciplines`. One discipline per service.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/services/catalog` | `services.read` | Now includes `disciplines: [{ id, name, serviceCount }]` (by name) and each service's `disciplineId` (or null). |
| PATCH | `/api/services/:id` | `services.edit` | Body `{ kind?, disciplineId? }`. Needs at least one; `disciplineId: null` clears it. Returns `{ id, kind, disciplineId }`. 400 if the discipline doesn't exist. |
| POST | `/api/services/bulk-update` | `services.edit` | Body `{ ids (1–200), kind?, disciplineId? }`. Needs at least one change. Returns `{ updated, unchanged }`. |
| POST | `/api/disciplines` | `services.edit` | Body `{ name }` (trimmed, 1–60). Returns 201 `{ id, name, serviceCount }`. 409 `duplicate_name` if the name is taken. |
| PATCH | `/api/disciplines/:id` | `services.edit` | Body `{ name }`. Returns `{ id, name, serviceCount }`. 404 if deleted, 409 if the name is taken. |
| DELETE | `/api/disciplines/:id` | `services.edit` | Soft delete. Its services' `discipline_id` is cleared. Returns `{ id, servicesCleared }`. |

Error messages never repeat the name that was sent.

## Access & audit
- **Roles:** owner and admin can view and edit. Staff have no access to services.
- **Audited** (ids and counts only, never names):
  - `service.updated` `{ changed: ['kind' | 'discipline'], kind?, disciplineId? }`, plus `via: 'bulk'` from a bulk edit.
  - `services.bulk_updated` `{ requested, updated, kind?, disciplineId? }`.
  - `discipline.created`.
  - `discipline.updated` `{ changed: ['name'] }`.
  - `discipline.deleted` `{ servicesCleared }`.
- The starting assignment in the migration isn't audited. It is a schema migration, and services aren't PHI.

## Notes
- The clients' and staff's service pickers aren't grouped by discipline yet; they list services by name.
