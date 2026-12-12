# VitalHIS — Feature Documentation

This folder documents the functionality built so far in the VitalHIS prototype
(`ui_kits/vitalhis_app/`), one subfolder per page/feature area. It exists so the
product can be exported and handed to a backend/implementation team with a
clear record of every screen, data model, interaction, and known gap — without
having to re-derive it from the prototype's React source.

**This documentation is kept in sync with the code.** Per `CLAUDE.md`, any
turn that adds or changes a design/feature must update the matching doc (or
add a new subfolder) in the same turn.

## Index

| Folder | Covers |
| --- | --- |
| [`dashboard/`](dashboard/README.md) | Home / overview screen |
| [`calendar/`](calendar/README.md) | Schedule (Day/Week/Month/Agenda) + Floor view |
| [`appointments/`](appointments/README.md) | New Appointment / Edit / Detail drawers, booking logic |
| [`clients/`](clients/README.md) | Client directory, profile, segments, intake, waitlist |
| [`client-availability/`](client-availability/README.md) | **BUILT** — client profile Schedule tab (weekly windows, location/service/provider-scoped rules, away periods, booking preferences) + its org settings + booking-time enforcement |
| [`staff/`](staff/README.md) | Staff directory, profile, roles & permissions, schedules, time off, access/security |
| [`locations/`](locations/README.md) | Branch → Building → Floor → Room hierarchy + floor-plan editor |
| [`services/`](services/README.md) | Service catalog, categories, packages |
| [`rates/`](rates/README.md) | Price list, rate cards, tax rules + the pricing engine |
| [`invoices/`](invoices/README.md) | Invoice list (static demo — not yet wired up) |
| [`discounts/`](discounts/README.md) | Line & invoice discounts, coupons, referrals |
| [`forms/`](forms/README.md) | Form builder, field types, templates, submissions |
| [`navigation-shell/`](navigation-shell/README.md) | Sidebar, header, mobile shell, routing/IA |
| [`tabs/`](tabs/README.md) | **BUILT** — browser-style multi-tab workspace strip above the desktop shell |
| [`auth-onboarding/`](auth-onboarding/README.md) | Sign in / create account, 4-step onboarding wizard |
| [`settings/`](settings/README.md) | Org-level organization settings — grouped two-pane shell; General (terminology) + Team built, 20 placeholder categories across 8 groups |
| [`configuration/`](configuration/README.md) | **BUILT** — fixed-field value lists (appointment status/type, client status): locked system defaults + full CRUD on custom values |
| [`audit-log/`](audit-log/README.md) | Central HIPAA audit trail (Settings → Security & data) — action tabs, filters, diffs, retention, CSV export |
| [`record-numbering/`](record-numbering/README.md) | **BUILT** — human-readable record numbers (`MRN-`, `INV-…`, etc.) on every entity + global ⌘K record search + location-visibility scope; spe
| [`keyboard-shortcuts/`](keyboard-shortcuts/README.md) | **BUILT** — app-wide keyboard shortcuts, the `?` reference overlay, and the `window.SHORTCUTS` single-source-of-truth registry that keeps it current |
| [`boot-loader/`](boot-loader/README.md) | **BUILT** — static app-shell skeleton shown in `index.html` until React mounts, masking the in-browser Babel transpile wait |

## How to read these docs

Each page's `README.md` follows the same shape:

1. **Overview** — what the screen/feature is for.
2. **Screens & states** — the views, tabs, modes it supports.
3. **Data model** — the fields/entities it reads and writes, taken directly
   from `data.jsx` and each feature's `*Kit.jsx` store.
4. **Interactions & business rules** — what the user can do, and any logic
   worth carrying into a real backend (conflict detection, access grants,
   segment rules, etc.).
5. **Persistence** — the `localStorage` key the prototype uses to fake
   durability (prototype-only; a real backend replaces this with an API).
6. **Backend / build notes** — gaps, stubs, and things a backend implementer
   needs to design for that aren't visible just from clicking the prototype.

## Source map

The design system's app UI kit lives at `ui_kits/vitalhis_app/`:

- `index.html` — app shell, screen router (`SCREEN_MAP`), theme + platform state
- `shared.jsx` — Icon, Badge, Avatar, Button, StatCard, PageHeader, Tabs, SectionTabs, etc.
- `data.jsx` — all demo data (appointments, clients, staff, locations, services, forms)
- `Navigation.jsx` — desktop `Sidebar` + `AppHeader` + `SubNav`, and the full IA (`NAV_SECTIONS`/`SUBNAV`)
- `MobileShell.jsx` — phone shell (top bar, bottom tabs, drawer, "More" sheet)
- `pages/*.jsx` — one file (or kit + screen split) per feature area
- `auth.html` + `AuthScreens.jsx` + `Onboarding.jsx` — signed-out experience
