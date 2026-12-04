# Rates

Source: `ui_kits/vitalhis_app/pages/Rates.jsx` + `pages/BillingKit.jsx`
(shared pricing engine) + `pages/PricingHistoryKit.jsx` (dated price
timeline). The design-system standalone copies (`pages/RatesStandalone.jsx`,
`pages/BillingKit.jsx`, `pages/PricingHistoryKitStandalone.jsx`, compiled into
`_ds_bundle.js`) are kept in sync with the live app files and now carry the
full model: location pricing (uniform vs per-location, tiers, absolute
per-branch/tier overrides) and price history / scheduled changes. · Routes:
`rates` (Price list), `rates.locations` (Location pricing), `rates.cards`
(Rate cards), `rates.tax` (Tax rules). All three are tabs (`SectionTabs`)
on one "Rates" screen; sidebar sub-pages jump to the matching tab and tab
clicks push the matching route (Appointments pattern, `onNavigate` prop).
Opening a rate card replaces the whole screen with the tabbed card detail
(back link returns to the Rate cards tab).

## Overview

The pricing layer that sits on top of the Service catalog. Pricing is now **three
composing layers**: a service's base price (`SERVICES[].price`, Layer 0);
**location pricing** (Layer 1) — absolute per-tier / per-branch prices that
*replace* base at a location; and **rate cards** (Layer 2) — named sets of
**percentage adjustments**, assigned to clients only, applied *on top of* the
resolved location price. The same resolution logic is exposed as engine helpers
so a real Invoice can price a line the same way the Price list previews it.

**Design decisions (locked with product, revised Jul 2026):**

- **Location price = absolute value, never a %.** The old "Downtown Premium"
  location-assigned rate card (+10% hack) was retired and replaced by real
  location prices (see Migration below).
- **The pricing setting**: `mode: 'uniform' | 'per-location'` on the Location
  pricing tab. Uniform = every location bills base; per-location = tier/branch
  overrides apply. Tiers & overrides are kept (but ignored) while uniform.
- **Location tiers** group branches so a price is set once for many branches
  ("Metro", "Community"); an individual branch override beats its tier; a
  branch belongs to at most one tier.
- Rate-card lines are **% adjustment only** — no fixed-price lines. Effective
  price = `locationPrice × (1 + adjust/100)`. Negative = cheaper, positive =
  premium.
- A client belongs to **one** rate card. Client cards and location prices
  **compose** (card % applies on top of the location price) — the old
  winner-take-all "client card beats location card" rule is gone because
  location pricing is no longer a card.
- **No quantity / volume** dimension (a session is qty 1).
- Resolution is by **specificity + effective date** — predictable and auditable.

## Screens & states

### Price list (`PriceListView`, default)

Stat row (services priced, active rate cards, average base price, active tax
rules). A **"Show pricing for"** control — segmented `Base price / A client /
A location` + pickers — recomputes the whole table through the engine. Client
mode also offers an optional **location select** so the two layers can be
seen composing (client card % on top of that branch's price); a context chip
names the resolved rate card and the branch's tier. The Base column shows the
**location-resolved** price with a map-pin marker (tooltip: original base →
tier/branch price) when an override replaced base. Table per active service:
base, adjustment (`resolveRate`), effective price, tax rate (`taxRateFor`),
and two discount-permission icons reflecting the service ∧ rate-card flags.
A real invoice line calls the same `resolveRate`.

### Location pricing (`LocationPricingView`, `rates.locations`)

The home of the **pricing setting** and Layer 1:

- **Setting panel** — segmented `Same at all locations / Varies by location`
  (`mode: uniform | per-location`). While uniform, the rest of the tab is
  dimmed/non-interactive and a note says tiers & overrides are kept but ignored.
- **Location tiers** — card grid (name, description, member-branch chips) with
  hover Edit/Delete; `TierForm` drawer (name, desc, branch chip picker — picking
  a branch moves it out of its current tier, keeping membership exclusive).
  Deleting a tier also removes that tier's price overrides. A note lists
  branches not in any tier.
- **Price editor** — a "Set prices for" scope select (every tier + every
  branch) + service search, then one row per active service following the
  LocationSettings **inherit/override idiom**: inherited rows show the dimmed
  inherited price (labelled `Base price` or `<Tier> tier`) + an **Override**
  button; overridden rows are tinted, show an `OVERRIDE` badge + editable
  `NumberInput` + a reset button. For a branch scope, "inherits" = its tier's
  price if set, else base.

All mode changes, tier CRUD, and override set/reset are written to the audit
log.

### Rate cards (`RateCardsView` → `RateCardDetail`)

Card grid (name, adjustment summary, effective-status badge, assigned
client/location counts, effective range). Each card carries the DS-wide
hover-reveal **Edit**/**Delete** icon buttons in its top-right corner (same
pattern as the Staff directory and Service catalog cards — see
`docs/navigation-shell/README.md`'s card convention) so a card can be renamed
or removed straight from the grid, without opening the detail view. Clicking
the card body (not the icon buttons) opens a **tabbed detail**
(per `CLAUDE.md`'s profile convention): identity header (with **Edit** and
**Delete** actions) + `SectionTabs`:

- **Rate lines** — the `% adjustment` rows (scope: all / category / service /
  package + target + signed %), with an inline example (`$80 → $68`). Add/edit
  via `RateLineForm`.
- **Assignments** — a searchable multi-select client combobox (`ClientMultiCombo`
  — type-to-filter, results capped at 50 with an "N more — keep typing" hint,
  selected clients render as removable pills; scales to any client list size).
  **Clients only** — the location chip picker was removed; location pricing is
  no longer done with cards.
- **Settings** — status, effective from/to (DS `DatePicker`), and the two
  **discount-permission toggles** (allow line / invoice discounts).

"Add rate card" opens `RateCardMeta` (name, description, status, dates,
permission toggles); lines & assignments are then managed in the detail. The
same `RateCardMeta` drawer is reused for **editing** the card's name/description
(and other meta) — reached via the **Edit** button in the detail header — so the
full CRUD set is: create (Add), read (grid + detail), update (Edit meta + inline
lines/assignments/settings), delete (Delete button, confirm dialog).

### Tax rules (`TaxView`)

Table of dated tax rules (name, rate %, applies to all-taxable / category /
service + target, effective range, status). Add/edit via `TaxForm`. Replaces
the placeholder `Service.taxable` boolean with a real, dated model —
`taxRateFor(service)` resolves service ▸ category ▸ all among active rules.

## Data model (`data.jsx`: `RATE_GROUPS`, `TAX_RULES`; store in `Rates.jsx`)

```
RateGroup (rate card):
  { id, name, desc, status: active|inactive,
    from, to,                          // ISO effective window ('' = open)
    allowLineDiscount, allowInvoiceDiscount,   // bool (default true)
    lines: [{ id, scope: all|category|service|package, targetId, adjust }],  // adjust = signed %
    clients: clientId[] }              // client-only; `locations` removed

LocationPricing (data.jsx: LOCATION_PRICING; store key locPricing):
  { mode: 'uniform' | 'per-location',
    tiers: [{ id, name, desc, branches: branchId[] }],   // branch in ≤ 1 tier
    overrides: { [serviceId]: { tiers:    { [tierId]:   price },
                                branches: { [branchId]: price } } } }  // absolute prices

TaxRule:
  { id, name, rate (number %), applies: all|category|service, targetId,
    status: active|inactive, from, to, note }
```

## Interactions & business rules

- **Resolution** (`resolveRate` in BillingKit): the layers **compose** —
  1. `locationPriceFor(service, branchId)` resolves the unit price:
     **branch override ▸ tier price ▸ base** (base when mode is uniform or no
     branch in context).
  2. The client's single active rate card (if any) applies its most specific
     line — `groupLineFor`: **service ▸ category ▸ all** — as a % on top.
  Only cards whose effective window contains "today" (`effStatus === 'active'`)
  participate. Return value carries `{ base (location-resolved), svcBase, loc,
  price, adjust, group, line, source }`.
- **Discount permission** is **most-restrictive-wins** (`lineDiscountAllowed` /
  `invoiceDiscountAllowed`): a `false` on **either** the service or the resolved
  rate card blocks that discount type. There is no "override to allow."
- `clientGroup(clientId)` returns the single card a client resolves to (for
  display on the Price list).
- Effective status (`effStatus`) is derived from `status` + `from`/`to`:
  `inactive` / `expired` / `scheduled` / `active`.

## Persistence

`localStorage` key **`vitalhis_rates_v1`** — `{ groups, tax, locPricing }`,
seeded from `data.jsx`. On load the store mirrors these back onto
`window.RATE_GROUPS` / `window.TAX_RULES` / `window.LOC_PRICING` so the engine
helpers (`resolveRate`, `locationPriceFor`, `taxRateFor`) — which read the
window seeds — always see the latest edits.

**Migration (Jul 2026)**: a cached pre-location-pricing blob (no `locPricing`
key) is migrated on load — `locPricing` is seeded from `LOCATION_PRICING`, the
old location-assigned `rg-dtc` "Downtown Premium" card is dropped, and stray
`locations` arrays are stripped off remaining cards.

## Backend / build notes

- The engine (`BillingKitUiKit.jsx`) is the single source of truth a real
  **Invoice** must call to price a line — do not re-implement resolution in the
  invoice screen. See `docs/invoices` for where the pipeline continues
  (line discount → coupon → subtotal → invoice discount → referral → tax).
- **Location prices should be stored sparsely** (only overrides), exactly as the
  prototype does — effective price = branch override ?? tier price ?? base — so
  a base-price change propagates to every non-overriding location automatically
  (same principle as per-location settings, `docs/locations`).
- Price history / scheduled changes (below) currently apply to the **base**
  price only; dating location overrides the same way is a backend follow-up.
- Rate-card **assignment** is stored on the card (`clients`) for the prototype.
  A real schema more likely stores `rateGroupId` on the client and enforces
  "one card per client" there.
- `scope` is an open enum on purpose — a future `payer`/`contract` scope (insurer
  fee schedules) can slot in without reshaping the model. Payer pricing is
  explicitly **out of scope for v1**.
- Tax is intentionally single-rate per rule; multi-jurisdiction / compound tax
  is a roadmap item (`Features Page.html` → "Real tax engine").

## Price history & scheduled changes (PricingHistoryKit.jsx)

The Price list gained a **Since** column (start date of the current price, plus a
clock icon when a future change is scheduled) and a per-row **price history
drawer** (`PriceHistoryDrawer`): the service's full dated price timeline —
price, start date, end date, line/invoice discount-permission flags per period,
status badge (Past / Current / Scheduled), apply-to note and reason. From the
drawer the user can **schedule a price change** (`PriceScheduleForm`: new price,
required start date, optional end date, discount toggles for the period,
booked-session scope, reason) and edit / cancel scheduled entries. Both the
schedule form and the Services price-edit dialog show a live plain-language
recap (`PhSummary`) above the footer once price + start date are set — e.g.
"New bookings from July 1, 2026 will be priced at $80.00, ongoing until
changed again." — including booked-session scope and any blocked discount
types. Display-only; no data-model change.

**Data model** — on each service (`svcStore`, key `vitalhis_services_v1`):

```
priceHistory: [{ id, price, from ('' = always), to ('' = ongoing),
  allowLineDiscount, allowInvoiceDiscount,
  applyTo: future|unbilled, reason, changedBy, changedAt }]
```

Services without a history get a synthetic "initial catalog price" entry derived
from their flat fields (`priceHistoryOf`). `applyPriceChange` closes the
superseded entry the day before the new start, drops overridden scheduled
entries, and only updates the flat `price` / discount flags when the change is
effective today — the flat fields remain what the rest of the app (engine,
invoices) reads.

**Rules / HIPAA & audit notes:**

- Every price change, scheduled-change edit, and cancellation is written to the
  **audit log** (who, when, old → new, effective date, scope, reason).
- `applyTo` scopes repricing of existing bookings: `future` = new bookings only;
  `unbilled` = also reprice scheduled, uninvoiced sessions on/after the start
  date. **Invoiced sessions are never repriced retroactively** — billed amounts
  are immutable for audit integrity; adjustments go through credit notes.
- A real backend should apply scheduled entries with a dated job (or resolve
  price-by-date at billing time) and enforce the invoice-immutability rule
  server-side; RBAC: price management is an admin/billing-role capability, not
  a practitioner one.
