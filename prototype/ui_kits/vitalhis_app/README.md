# VitalHIS App — UI Kit

A high-fidelity click-through prototype of the VitalHIS healthcare scheduling application.

## How to use

Open `index.html` in your browser (or in the Design System preview). Navigate between screens using the left sidebar. Toggle light/dark mode with the moon/sun button in the header. State persists in `localStorage`.

## Screens

| Screen | Description |
|---|---|
| **Dashboard** | Stats overview + today's schedule list |
| **Calendar** | 5-day week view with colour-coded appointment blocks |
| **Clients** | Searchable/filterable client data table |
| **Staff** | Staff card grid with today's appointment count |
| **Invoices** | Invoice table with status badges and tabs |
| Others | Placeholder for Appointments, Locations, Rooms, Services, Rates, Discounts |

## File structure

```
index.html         Main app shell — load this. Holds <App>, theme/nav
                   state, the global CSS (scrollbars, theme logo swap,
                   transitions), and SCREEN_MAP (route id → page).

── Global layer (change once, applies to every page) ──
shared.jsx         Shared components exported to window:
                     Icon, Badge, Avatar, Button, StatCard,
                     PageHeader, SearchBar, FilterBtn, Tabs
Navigation.jsx     Sidebar, AppHeader — exported to window
data.jsx           Shared demo data + constants exported to window:
                     TODAY_IDX, APPT_C, APPOINTMENTS, CLIENTS,
                     STAFF_MEMBERS, INVOICES

── One file per page (edit in isolation) ──
pages/Dashboard.jsx    DashboardScreen
pages/Calendar.jsx     CalendarScreen (+ local grid helpers, ApptBlock)
pages/Clients.jsx      ClientsScreen
pages/Staff.jsx        StaffScreen
pages/Invoices.jsx     InvoicesScreen
pages/Placeholder.jsx  PlaceholderScreen (empty state for unbuilt screens)
```

Each page reads its components from `shared.jsx`/`Navigation.jsx` and its
data from `data.jsx` (both via `window` globals), then exports its own
`*Screen` to `window`. To add a page: create `pages/NewPage.jsx`, add a
`<script>` tag for it in `index.html`, and add a `SCREEN_MAP` entry.

## Components (shared.jsx)

| Component | Props | Notes |
|---|---|---|
| `Icon` | `name`, `size`, `strokeWidth`, `color` | Wraps Feather Icons |
| `Badge` | `status`, `label`, `pill` | Status: confirmed, active, completed, pending, cancelled, draft, overdue, paid, sent, consultation, treatment, followup, assessment, group |
| `Avatar` | `name`, `size` | Initials circle, auto-coloured |
| `Button` | `variant`, `size`, `icon`, `onClick`, `disabled` | Variants: primary, secondary, ghost, danger, accent |
| `StatCard` | `icon`, `value`, `label`, `delta`, `deltaUp` | Dashboard metric card |
| `PageHeader` | `title`, `subtitle`, children (action buttons) | Page title row |
| `SearchBar` | `placeholder`, `style` | Inline search input |
| `FilterBtn` | `children`, `icon` | Small filter/sort button |
| `Tabs` | `items [{id, label, count}]`, `active`, `onChange` | Pill tab bar |

## Appointment Types & Colors

Event tiles use the theme-aware `--tile-*` tone tokens (`colors_and_type.css`):
pastel fill + dark text in light mode, deep tinted fill + light text in dark mode.

| Type | Tone token set |
|---|---|
| Consultation | `--tile-info-*` |
| Treatment | `--tile-purple-*` |
| Follow-up | `--tile-success-*` |
| Assessment | `--tile-warning-*` |
| Group Session | `--tile-pink-*` |

Text on a tile: `--tile-fg` (title) / `--tile-fg-muted` (secondary).

## Dependencies

```html
<script src="https://unpkg.com/feather-icons/dist/feather.min.js"></script>
<script src="https://unpkg.com/react@18.3.1/umd/react.development.js" ...></script>
<script src="https://unpkg.com/react-dom@18.3.1/umd/react-dom.development.js" ...></script>
<script src="https://unpkg.com/@babel/standalone@7.29.0/babel.min.js" ...></script>
```

CSS tokens are loaded from `../../colors_and_type.css`.
