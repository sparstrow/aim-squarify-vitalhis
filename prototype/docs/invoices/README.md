# Invoices

Source: `ui_kits/vitalhis_app/pages/Invoices.jsx` · Route: `invoices`.

## Overview

A single static table screen for browsing invoices. **This is the least-built
feature in the kit** — it renders demo rows but has no create/edit flow, no
detail view, no state management, and no persistence.

## Screens & states

- Header: "Invoices" / "Manage client billing and payments", Export
  (secondary) and "Create Invoice" (primary) buttons — **neither button is
  wired to anything**.
- Tabs: All / Draft / Sent / Paid / Overdue — **tab counts are hardcoded
  strings** (42/5/12/22/3) and clicking a tab does not actually filter the
  table (the table always renders the full static `INVOICES` array).
- Search box and Filter/Sort buttons — decorative, not functional.
- Table (desktop) / card list (mobile): checkbox, invoice #, client, service,
  date, amount, status badge, due date (red text if overdue), row overflow
  menu (dots — no menu actually opens).
- Functional pagination footer — the shared **`Pagination`** component
  (segmented "rows per page · X–Y of Z · page N / M · prev/next" bar, DS
  "Option E"). Client-side over `INVOICES` (sorted set); rows-per-page
  50/100/200 (default 50), page jump via the current-page dropdown, resets to
  page 1 on page-size change.

## Data model

`INVOICES` (`data.jsx`), used as-is with no local store:
```
{ num, client, service, date, amount (formatted string, e.g. "$120.00"),
  status: draft|sent|paid|overdue, due }
```

Note `amount` is a pre-formatted display string here, unlike Services'
`price` (a number) — a real Invoices API should store numeric amounts and
format at render time.

## Backend / build notes

This page needs to be built out essentially from scratch against a real
model:

- **Invoice lifecycle**: draft → sent → paid / overdue, plus likely partial
  payments and voided/refunded states.
- **Line items**: linking to `SERVICES`/`SERVICE_PACKAGES` (see
  `services/README.md`) with quantity/price/tax per line, ideally generated
  automatically from a completed `APPOINTMENTS` entry.
- **Client + appointment linkage**: an invoice should reference the client
  record (`CLIENT_RECORDS`, see `clients/README.md`) and, where applicable,
  the appointment(s) it bills for — `Client.balance` (used throughout the
  Clients feature) should be derived from unpaid invoices rather than being
  its own hand-set field.
- **Payments**: recording a payment (method, amount, date), partial
  payments, and refunds.
- **Export**: PDF generation / accounting export.
- **Create Invoice** flow: a form/drawer consistent with the rest of the
  app's drawer pattern (see `services/README.md`'s `SvcModal` or
  `staff/README.md`'s `StaffDrawer` for the established shape).

## Record numbering (Jul 2026 — docs/record-numbering)

- Invoice numbers upgraded in place from `INV-0042` to
  `INV-<BR>-<YYYY>-0042` (demo branch DTC); `displayNo` aliases `num`.
  Invoice column widened for the longer number; searchable via global ⌘K.
- Backend: org-wide atomic sequence + branch/year segments; immutable, never
  reused (kept after void/delete for audit), unique index.
