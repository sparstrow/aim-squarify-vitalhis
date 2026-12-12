# Record Numbering & Location Scoping — Build Plan

> **Status: BUILT (Jul 2026)** — all phases shipped in one pass; see the
> implementation notes at the end. This doc remains the spec + rationale
> for (A) production-grade human-readable record numbers and (B) the related
> multi-location architecture decision. Build it **phase by phase** — each phase
> is self-contained so it can be done in a fresh chat without loading the whole
> history. Tick the checkboxes as phases land and keep this file the source of
> truth. Per `CLAUDE.md`, update the affected `docs/<page>/README.md` in the
> same turn each phase ships.

---

## 1. Why

Staff need a stable, human-readable identifier to **say out loud and type into
search** to point at an exact record ("pull up MRN-000123", "invoice
INV-DTC-2026-0042"). Today the app has only internal slug/int ids (`cl-1`,
`st-3`, `id:1`) and a few ad-hoc codes (`INV-0042`, `CONS-01`, `DTC`) with no
shared convention. These display numbers will also be the **API path
identifier** for get/update calls, so they must be designed as
production-grade business keys, not cosmetic labels.

## 2. Decisions locked

- **Two IDs, never overloaded.** Internal `id` stays the immutable FK (never
  shown, never changes, joins tables). A **new dedicated `displayNo` field** is
  the human-facing number. Do **not** rename existing ids.
- **Patient number = `MRN-…` and is OPAQUE / non-sequential.** It is the API
  key for patient records, so it must not be enumerable (a sequential MRN lets
  someone increment the URL and probe the roster — a HIPAA enumeration risk).
  Format: `MRN-` + unguessable suffix. A separate internal running sequence is
  kept **for staff-facing display/sort only**, never as the API key.
- **Transactional records = global sequence + branch code segment** for
  readability: `INV-DTC-2026-0042`, `APT-DTC-2026-000123`. The sequence itself
  is org-wide (not per-branch); the branch code is a readable segment so
  finance/front-desk can see origin at a glance. Year segment resets yearly.
- **Master records = fully global**, no branch segment: `STF-000123`,
  `SVC-001`, `PKG-001`, `BR-001`, `RM-0001`.
- **Architecture = centralized data + per-location RBAC scope filter, NOT
  separate per-location workspaces/data silos.** One patient record across all
  branches (continuity of care + avoids HIPAA duplicate-record problems), one
  central audit trail, config once with per-location overrides. Branches get an
  "isolated" experience via a *visibility setting* + RBAC scoping, not a
  separate data store. True separate tenants are reserved for legally distinct
  entities (multi-org) — a different, later feature.

### Production-grade requirements (all phases must honour)

- Dedicated `displayNo` per entity, distinct from `id`.
- Backend owns a **server-side per-entity sequence/counter** — atomic
  allocation, gap-tolerant. Never derived from array index or client state in
  production. (Prototype fakes it from creation order + documents this.)
- **Immutable + never reused** — assigned on create, kept after delete for
  audit; never renumbered.
- **Uniqueness constraint** on `displayNo` per entity (per branch where the No.
  is branch-scoped).
- **Indexed + searchable** in global search / command palette.
- **Patient No. is PHI**: auth-gated lookup, role + minimum-necessary scoped,
  and every view/search-by-No. is an audit-logged PHI access event. Never a
  guessable value in an unauthenticated URL; opaque token for any external
  (portal/email) link.

## 3. Numbering scheme — per entity

| Entity (data.jsx array) | Prefix / format | Scope | Notes |
| --- | --- | --- | --- |
| Clients / patients (`CLIENT_RECORDS`) | `MRN-<opaque>` | global | opaque API key; internal seq for display only |
| Staff (`STAFF_MEMBERS`) | `STF-000123` | global | |
| Appointments (`APPOINTMENTS`) | `APT-<BR>-2026-000123` | global seq, branch+year segment | |
| Invoices (`INVOICES`) | `INV-<BR>-2026-0042` | global seq, branch+year segment | already `INV-` — add branch+year |
| Payments (future) | `PAY-<BR>-2026-000123` | global seq, branch+year segment | when built |
| Services (`SERVICES`) | `SVC-001` | global | keep existing `code` as SKU |
| Service packages (`SERVICE_PACKAGES`) | `PKG-001` | global | |
| Branch (`LOCATION_TREE`) | `BR-001` | global | keep short `code` (DTC) for segments |
| Room | `RM-0001` | global | buildings/floors keep short codes |
| Waitlist (`CLIENT_WAITLIST`) | `WL-000123` | global | |
| Time-off (`STAFF_TIMEOFF`) | `TO-000123` | global | |
| Form/intake submissions (`CLIENT_INTAKE`) | `SUB-2026-000123` | global, year segment | |
| Referral events (`REFERRAL_EVENTS`) | `REF-000123` | global | |
| Forms templates (`FORMS`) | `FRM-001` | global | optional — for editor reference |

**Config / lookup tables** (roles, rate cards, tax rules, segments, discounts,
coupons) — **no friendly No. needed**; internal code is enough. Coupons already
carry a user-facing `code`.

## 4. Location scoping — the workspace decision (detail)

Rejected: **separate workspace per location.** Cons that killed it — fragments
patients (same person at two branches → two charts; care-continuity + HIPAA
duplicate-record problem), duplicated multi-site staff accounts, no org-wide
reporting without a merge layer, splintered audit trail, config drift, and
branch-scoped numbering collisions when records move.

Chosen: **centralized + per-location RBAC scope filter.** One patient/staff
record org-wide, config once with per-location overrides (hours/rooms/rates/tax
overrides already exist), one central audit trail, RBAC does the isolation.

To ship in Org Settings: a **location-visibility control** — "Users see all
locations" vs "Users see only their assigned location(s)" — plus keep the
existing per-location config overrides. Document the HIPAA scoping + central
audit-trail rationale.

---

## 5. Phased build checklist

Do these **in order**, one (or part of one) per chat. Each phase ends by
updating the relevant `docs/<page>/README.md` and, where status changes, the
`Features Page.html` `CATEGORIES`/`ROADMAP` arrays.

### Phase 0 — Foundation (data + helper)
- [x] Add a `displayNo` field to each entity array in
      `ui_kits/vitalhis_app/data.jsx` per the scheme in §3 (distinct from `id`).
- [x] Add a small helper (e.g. `formatDisplayNo(entity, row)` /
      `makeMrn()`) so numbers are generated one way, not hand-typed per row.
      Derive sequential numbers from creation order in the prototype.
- [x] Patient `MRN-` uses an opaque suffix; keep a separate internal sequence
      field for display sorting only.
- [x] Update `docs/README.md` index to list this doc.

### Phase 1 — Clients / patients (highest value + PHI)
- [x] Surface `MRN-` in the Clients list and the profile identity header.
- [x] Make it searchable in global search / command palette.
- [x] Document in `docs/clients/README.md`: data-model field, opaque-key +
      enumeration handling, audit-logged access, backend sequence notes.

### Phase 2 — Appointments & Invoices (transactional, branch+year)
- [x] Surface `APT-…` in appointment list/drawer; `INV-…` in invoice list.
- [x] Branch code + year segment; global sequence.
- [x] Make both searchable.
- [x] Update `docs/appointments/README.md` + `docs/invoices/README.md`.

### Phase 3 — Staff & Services/Packages (master records)
- [x] Surface `STF-` in Staff list + profile header; `SVC-`/`PKG-` in the
      service catalog.
- [x] Searchable.
- [x] Update `docs/staff/README.md` + `docs/services/README.md`.

### Phase 4 — Remaining tables
- [x] Locations (`BR-`, `RM-`), waitlist (`WL-`), time-off (`TO-`), intake
      submissions (`SUB-`), referral events (`REF-`), forms (`FRM-`).
- [x] Update each matching `docs/<page>/README.md`.

### Phase 5 — Location-visibility setting (RBAC scope)
- [x] Org Settings: "Users see all locations" vs "only assigned location(s)".
- [x] Wire branch scope into list filters where relevant (view-only in the
      prototype; documented as backend RBAC enforcement).
- [x] Document in `docs/settings/README.md` + `docs/locations/README.md`:
      centralized-vs-workspace rationale, HIPAA scoping, central audit trail.

### Phase 6 — Global search & polish
- [x] Ensure every `displayNo` is reachable from one global "jump to record"
      search (type a No. → open the record).
- [x] Consistent monospace styling for numbers across the app.
- [x] Final `Features Page.html` `CATEGORIES`/`ROADMAP` update.

---

## 6. Implementation notes (prototype — Jul 2026)

- **Phase 0** — `displayNo` is assigned programmatically at the end of
  `ui_kits/vitalhis_app/data.jsx` (one numbering block, not hand-typed rows):
  sequences derive from array creation order; `window.RecordNo` exposes
  `pad`, `year`, `mrnSuffix`, `assignLocationNos`. MRN suffix is a
  deterministic FNV-hash → base-31 alphabet (no 0/1/I/L/O) stand-in for a
  server-generated opaque key; `mrnSeq` kept for display-sort only.
- **Appointments**: the live Appointments/Calendar dataset is `CAL_EVENTS`
  (CalendarKit.jsx) — numbered there in chronological order. The static demo
  `APPOINTMENTS` array is numbered too. All demo transactional records use
  branch code `DTC` (they all originate at Downtown in the demo data).
- **Surfacing**: Clients list secondary line + profile header chip (MRN);
  Staff card meta + profile header chip (STF); Services/Packages catalog
  (SVC/PKG); Invoices list (`num` upgraded in place to
  `INV-DTC-2026-####`); appointment detail drawer (APT); waitlist rows (WL).
  TO/SUB/REF/BR/RM/FRM are numbered in data and reachable via global search;
  their list-row surfacing is left to each page's next design pass.
- **Global search** (Phase 6): `pages/CommandPalette.jsx` — ⌘K/Ctrl+K or the
  header "Search records…" pill; searches every displayNo + name, monospace
  numbers, keyboard nav. Client/staff results deep-link into the profile via
  `window.__recordJump` + the `vh-record-jump` event (consumed by
  ClientsScreen/StaffScreen). Opening PHI from search calls
  `window.logAudit` (HIPAA audit controls). Production: server-side indexed
  displayNo lookup, auth-gated + RBAC/branch-scope filtered, minimum-necessary.
- **Phase 5**: Settings → Team → "Location visibility" (all vs assigned
  location(s)), persisted in `orgStore.locationVisibility`, audit-logged.
  View-only in the prototype; production enforces the scope server-side on
  every query. Centralized-vs-workspaces rationale lives in §4.
- **Backend build**: per-entity atomic sequences, uniqueness constraints, and
  immutability per §2 — the prototype's creation-order derivation is a fake to
  replace wholesale.

- **Persisted-store hydration**: `cliStore.load` (ClientsKit) and
  `stfStore.load` (StaffKit) hydrate `displayNo`/`mrnSeq` onto records
  loaded from localStorage (stores predating the numbering block), matching
  seeds by id; in-app-created records get a fresh opaque MRN / next sequence.
  The CommandPalette indexes these same stores (not the pristine seed arrays),
  so deleted/added clients & staff stay in sync with search. UI guards render
  no number chip when `displayNo` is absent (no dangling separators).
