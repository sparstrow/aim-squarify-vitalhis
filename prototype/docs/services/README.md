# Services

Source: `ui_kits/vitalhis_app/pages/Services.jsx` · Routes: `services`
(catalog), `services.categories`, `services.packages`. All three are tabs
(`SectionTabs`) on one screen under a single "Services" header; sidebar
sub-pages jump to the matching tab and tab clicks push the matching route
(Appointments pattern, via an `onNavigate` prop from the shell).

## Overview

The bookable service catalog: individual services (with duration/price/tax/
eligible providers), catalog categories, and bundled service packages.

## Screens & states

### Catalog (`CatalogView`, default view)

Stat row: Total services, Active, Categories, Average price. Tabs: All + one
per category (with per-tab counts). Search box (name/code). Table: service
(name + code), category, duration, price, providers (count), status badge
(Active/Inactive), row actions (edit/delete). Header actions: Export,
"Add Service".

### Categories (`CategoriesView`)

Card grid: colored icon tile, name, service count, description, row actions.
"Add Category" opens `CategoryModal` (name, description, color swatch picker
from `CATEGORY_COLORS`, which reuses the appointment-type palette).

### Packages (`PackagesView`)

Card grid: package name, status badge, description, chip list of included
services, sessions count, price. "Add Package" opens `PackageModal`.

## Data model (`svcStore` in `Services.jsx` + `data.jsx` seed)

**Service** (`SERVICES`):
```
{ id, name, code, category (categoryId), type (→ appointment-type color: consultation|treatment|followup|assessment|group),
  duration (minutes), price, taxable (bool), status: active|inactive,
  providers: staffName[], description,
  allowLineDiscount (bool, default true), allowInvoiceDiscount (bool, default true) }
```

The two `allow*Discount` flags feed the Discounts engine: a service that turns
either off can never receive that discount type, regardless of any active
discount rule (most-restrictive-wins with the rate card's own flags — see
`docs/rates` and `docs/discounts`). `price` here is the **base price** (Layer 0);
location pricing can replace it per tier/branch and client rate cards adjust
the result (see `docs/rates`).

**Category** (`SERVICE_CATEGORIES`): `{ id, name, color, desc }`.

**Package** (`SERVICE_PACKAGES`): `{ id, name, services: serviceId[], sessions, price, status: active|inactive, description }`.

## Interactions & business rules

- Deleting a **category** detaches it from any services (sets their
  `category` to `''`) rather than deleting the services.
- Deleting a **service** removes it from any package's `services` list.
- A service's `providers` list (by staff name, not id) is what should
  ultimately drive who can be booked for it in the Appointment drawer —
  today the drawer doesn't cross-check this (see `appointments/README.md`).
- The providers picker in the New/Edit service drawer reads the full
  practitioner roster (`STAFF_MEMBERS`/`stfStore`, role `rl-pract`), not a
  fixed 4-person list — it previously read a stale `window.STAFF` summary
  array that never reflected roster growth.
- It uses the shared `MultiSelect` combobox (`LocationKit.jsx`), not a wall
  of toggle chips — a chip-per-practitioner layout stops scaling well past
  ~10-15 people and breaks down completely at 100+. `MultiSelect` shows a
  closed trigger with a search-filtered dropdown (search appears once options
  exceed its threshold) and selected providers as removable pills below the
  trigger, so the control's size no longer depends on roster size. Same
  component the waitlist drawer uses for preferred providers/services
  (`ClientsKit.jsx`).

## Persistence

`localStorage` key **`vitalhis_services_v1`** — `{ services, categories,
packages }`, seeded from `data.jsx`.

## Backend / build notes

- `providers` should be a real staff-id relation, not a name string (same
  class of issue as Staff↔Appointments — see `staff/README.md`).
- Tax handling (`taxable` boolean) is now backed by a real **Tax rules** model
  under Rates — `taxRateFor(service)` resolves the effective rate (see
  `docs/rates`). The boolean stays as the on/off switch; the rate itself comes
  from the dated rules.
- Package pricing here is a flat bundle price; if packages need to track
  session consumption per client, that's a new relation between Clients and
  Packages not yet modeled anywhere.

## Record numbering (Jul 2026 — docs/record-numbering)

- `displayNo` = `SVC-001` / `PKG-001` on services and packages — global
  master-record numbers; the existing `code` (CONS-01) stays as the SKU.
  Surfaced as a dedicated **Service No.** column in the catalog table
  (`no` sort key, monospace) with the SKU `code` on the row's secondary line,
  and on package cards; catalog search matches it; global ⌘K search covers both.

## Price-change flow on Edit service (PricingHistoryKit.jsx)

On **Edit service** the Price field is read-only (formatted current price with
a pencil icon) — never a free textbox, so users can't casually retype a price
without understanding which booked sessions it affects. The pencil opens
`PriceScheduleForm` — the **same dialog** used by the Pricing › Price list
drawer, keeping the two flows synchronized — asking (1) the new price,
(2) a required start date + optional end date (DS DateField), (3) how booked
sessions are handled — "New bookings only" (booked sessions keep their booked
price) or "Also reprice booked, uninvoiced sessions" (invoiced sessions are
never changed — credit notes only), (4) discount-permission toggles for the
period, and (5) an optional reason recorded in the audit log; a live
plain-language recap (`PhSummary`) appears above the footer. Confirming
applies `applyPriceChange` to the form's draft `priceHistory`; the change is
committed only when the drawer's **Save changes** is clicked (cancelling the
drawer discards it). A future-dated change leaves the flat `price` untouched
until its start date, and a "$X scheduled from date" hint shows under the
Price field. **New service** creation keeps a plain price input (no history
yet). Full history + scheduled-change management lives on the **Pricing ›
Price list** page. Both the regular update and a dedicated price-change entry
(old → new, effective date, scope, reason) are written to the audit log.
`PriceChangeDialog` (the old save-time interstitial) remains for programmatic
price diffs but is no longer wired to Edit service.
