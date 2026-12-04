# VitalHIS Design System

## Overview

**VitalHIS** is a healthcare scheduling and practice management application. It covers the full operational lifecycle of a clinic or health practice: appointment scheduling, calendar management, staff management, client records, location and room management, service catalogue, rates, invoicing, and discounts.

This SaaS for any appointment/scheduling/ walk-in-based clinic (pediatric therapy, physiotherapy, dental, chiropractic, mental health, general/family practice, etc.). The model is a universal free Core tier (scheduling, appointments, walk-ins, client intake, billing, and a full reporting suite — identical across every clinic) plus specialty feature modules that unlock at higher subscription tiers based on the clinic type the owner selects.

The product targets clinic administrators, receptionists, and healthcare providers who need a clean, efficient tool for day-to-day operations. The design aesthetic follows **[shadcn/ui](https://ui.shadcn.com)** — minimalist, professional, and friendly, built on a neutral gray palette with a blue primary, subtle bordered cards, and a clean typographic foundation.

### Sources

The design system was created from the following materials:

- **Reference screenshot**: `uploads/Minimal design.png` — a SaaS scheduling dashboard (Brillance/Acrocraft) showing the target aesthetic: clean sidebar, data tables, status badges, subtle typography
- **Product brief**: Healthcare scheduling app with calendar, staff, clients, locations, rooms, services, rates, invoices, discounts
- No Figma file or codebase was provided; this system is built from scratch

---

## Content Fundamentals

### Voice & Tone

- **Professional but approachable.** VitalHIS speaks clearly and directly — no jargon, no medical formality. Think of a well-organised clinic reception desk: efficient, calm, friendly.
- **Second person ("you").** The interface addresses the user directly. "Create appointment", "Your clients", "Export your report."
- **Action-oriented.** CTAs lead with verbs: "Create Appointment", "Add Client", "Export", "Send Invoice". Never "New Appointment Form" or "Client Management Page."
- **Sentence case everywhere** in UI labels, descriptions, and helper text. Title Case is reserved for proper nouns (service names, room names, staff titles).
- **No emoji** in the product UI. The design relies on Feather/Lucide line icons for visual communication.

### Copy Patterns

| Context | Style | Example |
| --- | --- | --- |
| Page title | Sentence case, single noun/phrase | "Appointments", "Staff", "Invoice #INV-0042" |
| Subtitle/description | Short, factual, second-person optional | "Manage and view all client records" |
| CTA buttons | Verb + noun | "Create Appointment", "Add Client", "Export" |
| Empty states | Friendly, direct, with next action | "No appointments today. Create one to get started." |
| Error messages | Specific, never blaming | "Please enter a valid email address" |
| Confirmation | Affirming, past tense | "Appointment confirmed", "Invoice sent" |

### Numbers & Dates

- Currency: `$120.00` (always two decimal places)
- Dates: `30 May 2026` (day first, no comma), or `30 May` in compact contexts
- Times: `9:00 AM`, `2:30 PM` (12-hour, space before AM/PM)

---

## Visual Foundations

### Color System

Built on **[shadcn/ui](https://ui.shadcn.com)** with a **Neutral** base color and **Blue** primary. The canonical shadcn CSS variables live in `colors_and_type.css` — `--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`, `--radius` (plus the matching `--sidebar-*` tokens) — defined in OKLCH for both light and dark. VitalHIS's existing semantic tokens (`--bg-*`, `--fg-*`, `--status-*`, `--appt-*`) are mapped on top of those shadcn variables so every component keeps working.

The primary color is **Clockify Blue** — an azure: `#0287c5` (CTA) in light, `#03a9f4` (brand blue) in dark. Blue drives primary buttons, links, focus rings, and the active sidebar item. The neutral gray scale handles all surfaces, borders, and text. Status and appointment-type colors are the only other chromatic accents in the product (green/amber/red/blue/purple/pink), used for statuses and event types.

| Role | Light | Dark |
| --- | --- | --- |
| `--primary` | `#0287c5` | `#03a9f4` |
| `--background` / `--bg-base` | `#ffffff` / `#f5f5f5` | `#0a0a0a` |
| `--card` / `--bg-surface` | `#ffffff` | `#171717` |
| `--border` | `#e5e5e5` | `rgba(255,255,255,.10)` |
| `--foreground` / `--fg` | `#0a0a0a` | `#fafafa` |
| `--muted-foreground` / `--fg-secondary` | `#737373` | `#a1a1a1` |

Semantic status colors (green/amber/red/blue) are used only for appointment and invoice statuses, never as brand accents.

### Typography

- **Display & UI font**: [Geist](https://vercel.com/font) (the typeface shadcn.com itself ships) — used for everything: page titles, headings, labels, body copy, buttons, table cells. A single geometric grotesque across all sizes. Self-hosted as a variable font; also installable with `npm i geist`.
- **Mono font**: [Geist Mono](https://vercel.com/font) — used for invoice numbers, monetary amounts, hex codes, and code contexts.

> Geist is licensed under the SIL Open Font License and is free to use.

Type scale is based on a 15px base (`--text-base`), with a 1.5 line-height for body text. Section labels use 10–11px, uppercase, letter-spacing 0.07–0.09em.

### Spacing

4px base unit. All spacing tokens are multiples: `--space-1` (4px) → `--space-24` (96px). Content areas use 28–32px padding. Cards use 18–22px internal padding. Table rows are 52px tall.

### Backgrounds & Surfaces

- **No gradients.** All backgrounds are flat solid colors.
- **No full-bleed images.** The UI uses white/light-gray surfaces only.
- **Two background levels**: `--bg-base` (muted neutral) for the app shell; `--bg-surface` (`--card`, white) for cards, panels, and table rows.
- **Dark mode**: shadcn neutral surfaces (`#0a0a0a` page, `#171717` card, `#262626` popover/elevated).

### Borders & Cards

- Cards: `border-radius: var(--radius-xl)` (12px), `border: 1px solid var(--border)`, `box-shadow: var(--shadow-sm)`, `background: var(--card)`. Subtle border + soft shadow, shadcn-style.
- Inputs & buttons: `border-radius: var(--radius-md)` (8px), `border: 1px solid var(--input)`.
- Tables: flat, no outer border. Only horizontal row dividers (`1px solid var(--border)`).

### Shadows

Very subtle. shadcn-style two-layer shadows. Used sparingly — only on cards and elevated elements (modals, dropdowns, buttons). Not on flat table rows or inline elements.

### Corner Radii

Derived from `--radius` (`0.625rem` / 10px):
- Inputs, buttons: `var(--radius-md)` (8px)
- Cards, panels: `var(--radius-xl)` (12px)
- Pills (badges, tabs): `9999px`
- Avatars: `50%` (circles)

### Icons

Feather Icons (line, 1.75px stroke). See **Iconography** section below.

### Animation

- **Minimal.** Only two types: color/bg transitions on hover states (150ms), and sidebar/modal entrance (200ms, `ease`).
- No bounces, springs, or decorative motion.
- Hover states: `background` color shift only (no scale, no opacity change).
- Press/active states: slightly darker background.

### Imagery

No photography in the product UI. Avatars are generated as initials circles with colorized backgrounds (drawn from the appointment-type color palette for visual variety).

---

## Iconography

VitalHIS uses **[Feather Icons](https://feathericons.com/)** — a minimal, 24×24 SVG icon set with 1.75px stroke weight.

- **CDN**: `https://unpkg.com/feather-icons/dist/feather.min.js`
- **Usage in React**: Load feather via script tag, then use the `Icon` component from `ui_kits/vitalhis_app/shared.jsx`:

  ```jsx
  <Icon name="calendar" size={16} strokeWidth={1.75} />
  ```
- **Usage in plain HTML**: Add `<i data-feather="home"></i>` and call `feather.replace()`.
- **No emoji** as icons.
- **No filled icons** — always the outline/stroke variant.
- **Stroke width**: 1.75px default; 2px for active/selected states.

Key icon mappings:

| Feature | Icon name |
| --- | --- |
| Dashboard | `home` |
| Calendar | `calendar` |
| Appointments | `clock` |
| Clients | `users` |
| Staff | `user` |
| Locations | `map-pin` |
| Rooms | `grid` |
| Services | `briefcase` |
| Rates | `dollar-sign` |
| Invoices | `file-text` |
| Discounts | `tag` |
| Settings | `settings` |
| Search | `search` |
| Filter | `filter` |
| Notifications | `bell` |
| Add/Create | `plus` |
| Context menu | `more-horizontal` |

---

## File Index

```
/
├── README.md                        ← This file
├── SKILL.md                         ← Agent skill entrypoint
├── CLAUDE.md                        ← Per-project agent instructions
├── package.json                     ← Lists the real `geist` font package (dev handoff)
├── colors_and_type.css              ← All CSS tokens (Geist scale + semantic, type, spacing, shadows)
│
├── assets/
│   ├── logo-mark.svg                ← ECG mark, black tile (light backgrounds)
│   └── logo-mark-white.svg          ← ECG mark, white tile (dark backgrounds)
│
├── components/                      ← Exported DS components (compiled into _ds_bundle.js)
│   ├── StatusBadge.jsx              ← Status indicator pill (confirmed/pending/cancelled/…)
│   ├── StatusBadge.d.ts             ← TypeScript types for StatusBadge
│   ├── status-badge.html            ← @dsCard preview — Components group
│   ├── FilterDrawer.jsx             ← Right-side facet filter panel (search-within, collapsible sections)
│   ├── FilterDrawer.d.ts            ← TypeScript types for FilterDrawer
│   ├── filter-drawer.html           ← @dsCard preview — Components group
│   ├── QuickFilter.jsx              ← Inline filter-chip builder (field → operator → value)
│   ├── QuickFilter.d.ts             ← TypeScript types for QuickFilter
│   ├── quick-filter.html            ← @dsCard preview — Components group
│   ├── AdvancedFilter.jsx           ← AND/OR condition builder (typed operators) + AdvancedFilterModel helpers
│   ├── AdvancedFilter.d.ts          ← TypeScript types for AdvancedFilter
│   ├── advanced-filter.html         ← @dsCard preview — Components group
│   ├── RefreshButton.jsx            ← Reload action button — ECG-trace loading state instead of a spinner
│   ├── RefreshButton.d.ts           ← TypeScript types for RefreshButton
│   ├── refresh-button.html          ← @dsCard preview — Components group
│   ├── DateRangePicker.jsx          ← From/To range filter, real calendar popover
│   ├── DateRangePicker.d.ts         ← TypeScript types for DateRangePicker
│   ├── date-range-picker.html       ← @dsCard preview — Components group
│   ├── DatePicker.jsx               ← Single-date field, real calendar popover
│   ├── DatePicker.d.ts              ← TypeScript types for DatePicker
│   └── date-picker.html             ← @dsCard preview — Components group
│
├── preview/                         ← Design System tab cards (static HTML showcases)
│   ├── colors-brand.html            ← Blue primary + neutral scale + theme demo
│   ├── colors-neutral.html          ← Neutral scale + light/dark surfaces
│   ├── colors-semantic.html         ← Status + appointment type colors
│   ├── geist-scale.html             ← shadcn canonical tokens + radius scale
│   ├── type-display.html            ← Geist display weights
│   ├── type-ui.html                 ← Geist UI scale + weights
│   ├── spacing-tokens.html          ← Space scale + border-radius
│   ├── shadows-elevation.html       ← Shadow tokens + focus rings
│   ├── comp-buttons.html            ← Button variants × sizes × states
│   ├── comp-badges.html             ← Status badges + appointment chips
│   ├── comp-inputs.html             ← Form input states
│   ├── comp-data-table.html         ← Table row patterns
│   ├── comp-cards.html              ← Stat card + appointment card
│   ├── comp-navigation.html         ← Sidebar nav + tab bar + search
│   └── brand-logo.html              ← Logo mark + wordmark
│
└── ui_kits/
    └── vitalhis_app/
        ├── index.html               ← Interactive click-thru app (load this!)
        ├── auth.html                ← Sign in / Create account + 4-step onboarding wizard
        ├── shared.jsx               ← Icon, Badge, Avatar, Button, StatCard, PageHeader, etc.
        ├── data.jsx                 ← Shared demo data (CLIENTS, STAFF, APPOINTMENTS, etc.)
        ├── Navigation.jsx           ← Sidebar + AppHeader + SubNav
        ├── Tweaks.jsx               ← In-app tweaks panel (shape/accent/depth)
        ├── AuthScreens.jsx          ← Sign in, Create account, dark brand panel
        ├── Onboarding.jsx           ← Clinic details, Clinic type, Plan, Invite team
        └── pages/
            ├── Dashboard.jsx        ← Today's schedule, stats, quick actions
            ├── Calendar.jsx         ← Week/Day/Month/Agenda views + drag-to-reschedule
            ├── CalendarKit.jsx      ← Shared calendar engine (events, colors, MiniMonth)
            ├── CalendarFloor.jsx    ← Floor-plan room-occupancy overlay
            ├── AppointmentForm.jsx  ← New Appointment creation drawer (enterprise)
            ├── Clients.jsx          ← Clients section: list + full profile chart, segments, intake, waitlist
            ├── ClientsKit.jsx       ← Clients store + constants + add/edit/waitlist/segment/intake modals
            ├── ClientsViews.jsx     ← Segments · Intake forms · Waitlist sub-pages
            ├── Staff.jsx            ← Staff roster + availability
            ├── Invoices.jsx         ← Invoice list + status management
            ├── Locations.jsx        ← Location + room management
            ├── LocationKit.jsx      ← Shared location primitives (Select, Field, Chip, …)
            ├── Forms.jsx            ← Intake form builder
            └── Placeholder.jsx      ← Stub screen for nav items not yet built
```

### UI Kits

| Kit | Path | Screens |
| --- | --- | --- |
| VitalHIS App | `ui_kits/vitalhis_app/index.html` | Dashboard, Calendar (+ New Appointment drawer), Clients (list · profile · segments · intake · waitlist), Staff, Invoices, Locations, Forms |
| VitalHIS Auth | `ui_kits/vitalhis_app/auth.html` | Sign in, Create account, Onboarding (Clinic details · Clinic type · Plan · Invite team) |

### Exported Components

| Component | Props | Usage |
| --- | --- | --- |
| `StatusBadge` | `status`, `label?`, `size?` | Status indicator pill for appointments, invoices, clients |
| `QuickFilter` | `sections`, `value`, `operators?`, `onChange`, `icons?`, `groups?`, `clearLabel?` | Inline filter-chip builder (Linear/Notion style): a "+ Filter" palette drops each facet in as an editable `[field] [operator] [value] ✕` chip. Shares FilterDrawer's section shape; controlled via `value` + `operators` |
| `AdvancedFilter` | `fields`, `value`, `onOpen?`, `onApply`, `previewCount?`, `resultNoun?`, `title?`, `note?`, `label?` | AND/OR condition builder for lists past enumerable facets — typed operators per field kind (enum/text/date/number). Shares one filter state with QuickFilter; `AdvancedFilterModel` helpers (`matches`/`fromQuick`/`isSimple`/`toQuick`) round-trip the two |
| `FilterDrawer` | `open`, `onClose`, `sections`, `value`, `onApply`, `title?`, `width?`, `previewCount?`, `resultNoun?` | Right-side facet filter panel — the DS standard for any list that can grow past a few filter fields/values (see Calendar, Clients, Staff) |
| `DateRangePicker` | `value`, `onApply`, `placeholder?`, `style?` | From/To date-range filter — trigger button + real calendar popover. The DS standard; never hand-roll a date-range popover |
| `DatePicker` | `value`, `onChange`, `placeholder?`, `style?` | Single-date field — trigger control + real calendar popover. The DS standard; never use a raw `<input type="date">` |
| `RefreshButton` | `label?`, `loadingLabel?`, `loading?`, `onClick?`, `variant?`, `size?`, `disabled?`, `disabledReason?`, `iconOnly?` | Reload/refresh action. While `loading`, the icon swaps to a small scrolling ECG trace instead of a generic spinner; controlled by the host, respects prefers-reduced-motion |
