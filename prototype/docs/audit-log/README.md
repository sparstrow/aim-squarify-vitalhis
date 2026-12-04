# Audit Log

Source: `ui_kits/vitalhis_app/pages/AuditLogKit.jsx` (data layer),
`pages/AuditLog.jsx` (screen) · Route: `settings.audit-log`
(Settings → Security & data → Audit log; admin-only, `minRole: 'admin'`).

## Overview

Centralized, read-only audit trail satisfying the HIPAA Security Rule audit-
controls requirement (§164.312(b)): every **view, create, change, and delete**
of a PHI or practice-config record is recorded with **who / what action / when
/ which page / plain-English summary**, plus a **before→after field diff** for
changes. This replaces the piecemeal per-staff `access.auditLog` (Staff →
Security) as the single place to see activity across the whole app.

## Screens & states

- **Action-type tabs** with live counts: All · Created · Changed · Deleted ·
  Viewed · Exported · Security.
- **Toolbar**: search (user / resource / summary / page), date-range picker
  (DS `DateRangePicker`), filter drawer (DS `FilterDrawer`) with **Resource
  type** and **User** facets, column picker, and saved views (named, one
  flaggable as default that auto-loads).
- **Table**: sortable columns — Timestamp (locked/pinned), User (+role),
  Action, Resource type, Resource, Page, Summary. Each row expands to show the
  full page path, actor role, and a before/after diff table (or "No field-level
  changes recorded"). Paginated via the shared **`Pagination`** component (DS
  "Option E" segmented bar): rows-per-page 50/100/200 (default 50), page
  jump via the current-page dropdown, resets to page 1 on page-size or tab
  change.
- **Header actions**: retention-period selector (1/3/7/10 years · Indefinite;
  default 7 years) and **Export CSV** (exports the currently filtered set).
- **Compliance banner** stating entries are read-only and cannot be edited or
  deleted from the UI.

## Data model

Log entry (`vitalhis_audit_log_v1`, newest-first array):

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | Unique id |
| `ts` | ISO string | Server-authoritative in a real build |
| `actor` | `{ name, role }` | Who performed the action |
| `action` | enum | `created` · `changed` · `deleted` · `viewed` · `exported` · `security` |
| `resourceType` | enum | Clients · Staff · Appointments · Forms · Locations · Services · Rates · Discounts · Invoices · Settings |
| `resource` | string | The specific record label (e.g. client name, `INV-1042`) |
| `page` | string | Breadcrumb path where the action occurred |
| `summary` | string | Plain-English description |
| `diff` | `[{field, before, after}]` \| null | Field-level changes for `changed` entries |

Retention setting: `vitalhis_audit_retention_v1` → `{ period }`.

## Interactions & business rules

- **`window.logAudit({ action, resourceType, resource, page, summary, diff })`**
  is the single write API. `actor` defaults to the signed-in user
  (`AUDIT_CURRENT_USER`); a real backend stamps actor + timestamp server-side
  and never trusts the client. Appends + fires `vitalhis-audit-log-changed`;
  `useAuditLog()` subscribes so the viewer updates live.
- **Live-instrumented so far**: Staff access/security changes and role updates
  (`patchAccess`/`setRoles` in Staff.jsx), Clients (create/edit/delete of
  clients, segments, waitlist entries; clinical note add/delete) in
  Clients.jsx, Services (service/category/package create/edit/delete) in
  Services.jsx, Rates (rate card + tax rule create/edit/delete) in Rates.jsx,
  Discounts (line/invoice discount, coupon, referral create/edit/delete) in
  Discounts.jsx, Locations (branch/building/floor create, holiday add/remove,
  branch hours change) in Locations.jsx, Forms (create/duplicate/edit/delete
  of form templates) in Forms.jsx, Appointment create/edit/status
  changes incl. bulk (Appointments.jsx) plus **appointment CSV export**
  (`exported` action, records row count + scope), and two Settings actions —
  terminology preset switch and team location-access toggle (Settings.jsx).
- **Seeded history**: ~55 realistic entries across all resource/action types
  (incl. `viewed` PHI opens and `System` automated retention purges) so the
  viewer is populated on first load.
- The log is **append-only from the UI** — no edit/delete affordance by design.

## Persistence

- `vitalhis_audit_log_v1` — the log array (prototype localStorage).
- `vitalhis_audit_retention_v1` — retention period.
- `vitalhis_audit_saved_views` — saved viewer views.

## Backend / build notes

- **Server-authoritative logging.** Real audit entries must be written
  server-side on every PHI/config mutation and read — the client `logAudit`
  calls are demonstrative; a browser must never be the source of truth for an
  audit trail. Actor + timestamp come from the authenticated session.
- **Coverage gaps (still to instrument live).** Invoices has no mutation logic
  yet (Create/Export buttons are inert on a static table) — wire `logAudit`
  there once invoice create/edit/void/mark-paid actions are built. Locations'
  building-hours-override toggle and per-building hours edit are not yet
  instrumented (only branch-level hours + holidays are). **`viewed` logging**
  for real PHI profile opens (Clients/Staff/Forms) is likewise seeded but not
  yet wired to the actual view events. Add a `logAudit` call at each of those
  points as they are built out.
- **Immutability & retention.** The store must be tamper-evident (append-only,
  ideally hash-chained) and retained ≥6 years per HIPAA; the retention selector
  here is UI-only. Purges must themselves be logged (see seeded `System`
  entries).
- **Access control.** Viewing the audit log is admin-gated in the UI
  (`minRole: 'admin'`); the backend must enforce this server-side and log
  access *to the log itself*.
- **Export.** CSV export currently runs client-side over the filtered set; a
  real build should offer a server-generated, access-logged export for auditors.
