# VitalHIS Design System — Project Memory

## What this is
**VitalHIS** is a healthcare scheduling and practice-management SaaS for **any kind of clinic or health practice** that runs on appointments and/or walk-ins — not limited to a fixed list of specialties. Pediatric therapy, physio, dental, chiropractic, mental health, family practice, veterinary, dermatology, optometry, diagnostics, home-visit and multi-specialty practices are all examples, not the boundary. Assume an unknown clinic type unless the user says otherwise, and never hard-code a closed list of specialties into a feature.

It covers the full operational lifecycle: scheduling and calendar, appointments and walk-ins, client records and intake, staff, locations and rooms, services, rates, invoicing, discounts, forms, and reporting.

Business model: a universal free **Core** tier that is identical for every clinic, plus specialty feature modules that unlock at higher subscription tiers based on the clinic type the owner picks at onboarding.

Where things live: clickable prototype at `ui_kits/vitalhis_app/index.html` (signed-out flow in `auth.html`); DS components in `components/`; tokens in `colors_and_type.css`; functional spec in `docs/&lt;page&gt;/README.md`; feature status in `Features Page.html`. Full brand/product detail is in `README.md` — keep it there, not duplicated here.

## Target audience: design for the whole range, every time
VitalHIS serves one continuous spectrum, and every feature must work at **both ends and the middle**:

- **Solo end** — one practitioner who owns the clinic, works out of one room at one location, offers one service, and runs the entire business alone: they are the owner, the receptionist, the provider, and the biller. No colleagues, no roles to assign, no location switcher, no approval chains.
- **Network end** — a multi-location group with many staff across many roles, many services and rate cards, many rooms across buildings/floors, and thousands of clients. Delegation, permissions, cross-location scheduling, and reporting across the network are the daily reality.

Rules that follow from this:

1. **Never design only for the large case.** If a feature adds structure the solo user doesn't need (role pickers, location selectors, approval steps, assignment fields, multi-provider views), that structure must collapse or auto-fill for them — not appear as empty ceremony. A solo user should never be asked to choose the only option that exists.
2. **Never design only for the small case.** Every list, picker, and view must survive 1,000+ records and dozens of staff/locations (search, filter, pagination, virtualization, scoping) — see §Feature design &amp; implementation guidelines.
3. **Complexity is earned, not default.** Advanced structure appears as the clinic grows: adding a second location reveals location scoping; adding a second staff member reveals roles and assignment. Progressive disclosure driven by real data, not a "simple/advanced" toggle the user has to find.
4. **Configurability is the product.** Clinics differ, so most of the app must be customizable by the client. Anything a clinic would plausibly want to word or run differently belongs in settings, not hard-coded: terminology (client/patient/customer, appointment/session/visit, staff/provider/therapist), value lists (statuses, appointment types, client statuses), required vs. optional fields, numbering formats, hours and booking rules, notifications, permissions.
5. **Every new feature ships its settings.** When designing a feature, decide up front what belongs in **Organization settings** (clinic-wide policy), **Account/user settings** (personal preference), **Terminology** (what things are called), and **Configuration** (the value lists it depends on) — and build those alongside the feature, not later. Record them in the feature's `docs/&lt;page&gt;/README.md`.
6. **Tier awareness.** Note whether the feature is Core (every clinic) or a specialty module, and how it degrades when the module is off.

## HIPAA compliance — required for everything
This is a healthcare product handling PHI (patient health information). **Every setting, feature, screen, or flow built in this project must be HIPAA-compliant, and must be checked for compliance before being implemented.** If a proposed feature/design cannot be made HIPAA-compliant (e.g. it would expose PHI without proper access control/audit trail/encryption-in-transit assumptions, lacks minimum-necessary access scoping, lacks audit logging for PHI access/edits, or violates patient consent/authorization requirements), do not implement it as-is — flag the concern to the user and propose a compliant alternative instead. This applies to new features and edits to existing ones alike; call out any HIPAA-relevant considerations (access control, audit trail, data retention/visibility, consent) in the same turn the feature is built, and reflect them in the relevant `docs/&lt;page&gt;/README.md` under backend-build notes.

## Feature design checklist — run before building any feature
Every feature must be designed *fully*, so nothing gets deferred and "picked up later." Before finalizing a design, walk this checklist. It's a set of considerations, not a rote box-tick — for each item decide whether it applies, and if it does, design it in (don't leave it as a TODO). If an item genuinely doesn't apply, that's fine; the point is to have *considered* every one.

**Frontend vs. backend scope:** If a checklist item can't be (or doesn't need to be) implemented in the frontend prototype — real auth/session-backed RBAC enforcement, server-side minimum-necessary scoping, real audit persistence, actual email/SMS dispatch, server-side pagination at scale, etc. — don't leave it silently undone. Note it explicitly in that feature's `docs/<page>/README.md` backend-build notes as a backend requirement, so it's tracked for handoff instead of looking like a missed gap.

**When this applies:**
- **Net-new feature or screen →** run the full checklist below.
- **Edit to an existing feature / small tweak →** the full list is optional, but these are never skippable: HIPAA (§HIPAA), RBAC (§Role-aware), motion consistency (§Motion), and `docs/` + `Features Page.html` sync (§Keep docs / §Keep Features Page).

### Interaction & input
- [ ] **Mouse states** — hover, press/active, and any drag interaction (reorder, resize, drag-select).
- [ ] **Right-click context menu** — is there one? What actions belong in it, and do they duplicate what's reachable elsewhere?
- [ ] **Keyboard navigation** — full tab order, visible focus rings (via `--ring`), arrow-key movement inside composite widgets (lists, grids, menus), Enter/Space to activate, Esc to dismiss.
- [ ] **Keyboard shortcuts** — do power users need any (e.g. `/` search, `n` new, `⌘K`, `⌘Z` undo)? If so, make them discoverable (tooltips / a shortcuts sheet).
- [ ] **Touch / responsive** — works at smaller viewports; hit targets ≥44px.

### Feedback & motion
- [ ] **Motion** — hover / press / open-close / expand-collapse / tab transitions, using the shared tokens, respecting `prefers-reduced-motion`, consistent with sibling components. (see §Motion)
- [ ] **Loading states** — skeletons/spinners for async data; optimistic UI where it helps.
- [ ] **Empty states** — first-run, no-data, and no-results-after-filter each get a designed state with a next action, not a blank area.
- [ ] **Success & error feedback** — toasts, inline validation, and destructive-action safety (confirm dialog and/or undo).

### States & edge cases
- [ ] **Data scale** — designed for 0, 1, few, and 1,000+ rows (search, pagination, virtualization). (see §Feature design & implementation guidelines)
- [ ] **Overflow / truncation** — long names, long text, many badges degrade gracefully.
- [ ] **Failure states** — network error, permission-denied, partial data.
- [ ] **Disabled / read-only states** — shown, with a reason (tooltip) when relevant.

### Access, safety & correctness
- [ ] **RBAC** — which roles see/do what; hide vs. disable; field- and action-level. (see §Role-aware)
- [ ] **HIPAA / PHI** — access scoping, audit logging for view/edit, consent, minimum-necessary. (see §HIPAA)

### Content & clarity
- [ ] **Copywriting** — labels, helper text, error messages, tooltips written for real (no placeholder).
- [ ] **Accessibility** — contrast, ARIA roles/labels, screen-reader flow, never color-alone.
- [ ] **I18n / formats** — dates, times, timezones, numbers formatted correctly (esp. scheduling).

### Persistence & lifecycle
- [ ] **State persistence** — filters, sort, view prefs, in-progress form data (localStorage key or API).
- [ ] **Deep-linking / URL state** — can you land on and share this state?
- [ ] **New tab vs. same tab** — decide, *before implementing*, which pages/links this feature opens in a new tab vs. navigating in place. Open in a new tab when the target is a distinct reference/record the user needs alongside their current context (e.g. a patient/client profile opened from a list while keeping the list, a printable/report view, external docs), and navigate in place for primary within-flow steps. Be consistent with how the same target is opened elsewhere in the app, and note the chosen behavior in the feature's `docs/&lt;page&gt;/README.md`. (see §New tab vs. same tab)
- [ ] **Date/date-range fields** — use the DS `DatePicker` / `DateRangePicker`, never a bespoke inline one. (see §Calendar / date-picker)
- [ ] **Profile pages** — single-record pages use `SectionTabs`. (see §Individual profile pages)

### Process
- [ ] **User-journey mapping first** — trace the whole day-to-day flow end to end before building. (see §Feature design & implementation guidelines)
- [ ] **Docs + Features Page sync** — update `docs/<page>/README.md` and `Features Page.html` in the same turn. (see §Keep docs / §Keep Features Page)

## Asking decision-making questions — always give scored context
Whenever a question via `questions_v2` asks the user to make a design/product decision (not a pure preference like color), give context for each option: its pros, its cons, a score out of 10, and which option is recommended and why. Put this in the question's `subtitle` (concise — pros/cons as short phrases, e.g. "Pros: X, Y. Cons: Z. Score: 7/10.") and name the recommended option explicitly (in the subtitle or as part of the option label). Don't ask bare options with no evaluation.

## Design language: shadcn/ui (ALWAYS)
This project uses the **shadcn/ui** design system for everything — colors, typography, layout, spacing, radius, and components. Always design in the shadcn/ui idiom. Do **not** use the old Geist / Vercel monochrome language.

- **Base color:** Neutral (shadcn neutral gray scale).
- **Primary color:** Clockify Blue — azure (`#0287c5` light CTA / `#03a9f4` brand, used in dark). Blue is the primary action / accent color.
- Use shadcn's CSS variable token names: `--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`, `--radius`. Keep the existing VitalHIS semantic aliases mapped on top so components keep working.
- Components follow shadcn conventions: `rounded-md` controls (buttons/inputs ~h-9), `rounded-xl` cards with subtle border + `shadow-sm`, muted sidebar, focus rings via `--ring`, subtle borders.
- Keep both light and dark themes.

## New tab vs. same tab — decide before implementing
Before building any feature that navigates or links to a page, explicitly decide which targets open in a **new tab** vs. **navigate in place**, and implement that decision — don't leave it to default `<a>` behavior.

- **New tab** when the target is a distinct reference or record the user typically needs *alongside* their current context, or that they'd want to keep open: opening a patient/client or staff profile from a list or search result while keeping the list, printable/exportable/report views, invoices/receipts, and any external URL.
- **Same tab (in-place nav)** for primary within-flow steps — moving between steps of a task, main nav destinations, and drill-downs that replace the current view by design.
- **Be consistent:** the same target opened from different places must use the same behavior everywhere.
- New-tab links must set `rel="noopener noreferrer"` and be keyboard/screen-reader accessible (indicate "opens in new tab").
- Record the chosen new-tab/same-tab behavior for each navigational target in the feature's `docs/&lt;page&gt;/README.md`.

## Individual profile pages: use tabs
Any single-record profile page (client profile, staff profile, and future ones — a location, an invoice, etc.) must split its content into `SectionTabs` (shared.jsx) rather than stacking everything on one long scrolling page. Keep the identity header (avatar, name, badges, key facts, primary actions) always visible above the tabs; put the rest of the record's sections (history, notes, forms, schedule, services, time off, etc.) behind tabs. See `CliProfile` in `pages/Clients.jsx` and `ProfileView` in `pages/Staff.jsx` for the pattern.

## Keep `Features Page.html` in sync — always
`Features Page.html` (project root) is the product's feature explorer — a marketing-style page listing every feature by status: **Live** (built & working), **Placeholder** (nav entry + stub screen exist but not designed), and **Planned** (roadmap, no screen yet). Its data lives in the `CATEGORIES` and `ROADMAP` arrays at the top of the file's script. **Any turn that ships a feature, turns a placeholder into a real screen, adds a new placeholder/nav item, or adds a roadmap item must update those arrays in the same turn** — move items between `live`/`placeholder`/`ROADMAP` as their status changes, matching `docs/navigation-shell/README.md`'s built/placeholder table. Don't skip this even for small changes.

## Motion: every interactive component needs it, and it must be consistent
Components must feel alive — hover, focus, press, open/close, expand/collapse, and route/tab transitions all need motion, not just color swaps. Motion must be applied **evenly across the whole app**, not just on newly-built screens:

- Always use the shared tokens in `colors_and_type.css` (`--ease-standard`, `--ease-decelerate`, `--ease-accelerate`, `--ease-in-out`, `--dur-instant/fast/base/slow/slower`) — never hand-roll a one-off duration/easing value.
- Match transition type to interaction: micro-interactions (hover, press, toggle) use `--dur-instant`/`--dur-fast`; panel/menu/modal open-close and tab/section switches use `--dur-base`/`--dur-slow` with `--ease-decelerate` (entering) / `--ease-accelerate` (exiting); layout reflow (expand/collapse, reorder) uses `--ease-standard`.
- When adding or editing a shared component (`components/`, `shared.jsx`), audit it against sibling components for motion consistency — same interaction should animate the same way everywhere (e.g. all dropdowns/popovers open with the same easing+duration, all buttons press the same way).
- Respect `prefers-reduced-motion` for anything beyond opacity/color fades.

## Keyboard shortcuts: one registry, always up to date
The app has a single source of truth for keyboard shortcuts: `window.SHORTCUTS` in
`ui_kits/vitalhis_app/pages/Shortcuts.jsx`, which drives the `?` reference overlay
(`ShortcutsOverlay`, opened via the `?` key, the header ⌘ button, or ⌘K search).
**Whenever you add, change, or remove a keyboard shortcut anywhere in the app,
update `window.SHORTCUTS` in the same turn** (add/edit its `scope`+`items` entry) —
never hand-maintain a second list, and never ship a shortcut that isn't in the
registry, or the reference silently drifts. New page-scoped shortcuts get a new
`{ scope, page, items }` group; keep each shortcut's `note` accurate for RBAC/other
caveats. Page handlers must guard against firing while typing in a field or while a
modal/drawer is open, and respect the relevant RBAC gate. See
`docs/keyboard-shortcuts/README.md`.

## Calendar / date-picker: always use the design system component
Never hand-roll a calendar/date-picker inline inside a page (e.g. a bespoke `DateRangeButton`-style popover with its own month-grid markup and a raw `<input type="date">`). This has happened repeatedly (Appointments date-range filter, etc.) and produces an unstyled control that doesn't match the DS. Instead use the DS components that already exist for this: `components/DateRangePicker.jsx` (From/To range, trigger button + calendar popover) and `components/DatePicker.jsx` (single date). Both live in `window.VitalHISDesignSystem_865c6e`. Import them (`const { DatePicker } = window.VitalHISDesignSystem_865c6e;`) everywhere a date or date-range field is needed — never inline a one-off. If a genuinely new date-picking need doesn't fit either, extend these components rather than writing a new bespoke one.

## Feature design & implementation guidelines
- **Analyze the user journey first.** Before writing code or finalizing a design, map out all possible user scenarios and how the user interacts with the feature during day-to-day use. Ensure the workflow is fully supported end to end.
- **Holistic coverage.** Ensure the feature's settings and capabilities cover all necessary edge cases and user plans relevant to that task.
- **Design for UI/UX scalability.** Always evaluate how the design handles large amounts of data. E.g. a client-selection feature should assume the list could grow to 1,000+ entries — a simple multi-select pill/picker is a poor choice at that scale; proactively suggest scalable alternatives (searchable dropdowns, pagination, data grids, etc.) instead.

## Role-aware architecture (RBAC) — always
Always build with role-based access in mind. Because multiple user types use the app, the UI (and any API) must dynamically adapt: conditionally render and secure components based on user role — from hiding individual data fields and action buttons to restricting entire pages and settings modules. Never default to a globally visible interface.

## Keep `docs/` in sync — always
`docs/` (one subfolder per page/feature, e.g. `docs/clients/`, `docs/staff/`) is the living functional spec of this prototype — written for a future backend/handoff team, not just a code comment. **Any turn that adds a feature, changes behavior, adds/changes a data field, or adds a new page/screen must update the matching `docs/<page>/README.md` in the same turn** (or add a new subfolder + entry in `docs/README.md`'s index if it's a new page). Cover: what changed, any new/changed data model fields, new interactions/business rules, persistence (localStorage key or API), and backend implications — following the existing five-section shape (Overview / Screens & states / Data model / Interactions & business rules / Persistence / Backend-build notes) used by every doc in that folder. Do not skip this even for small tweaks — a one-line addition to the relevant doc is enough; silently drifting the docs from the code is the failure mode this rule exists to prevent.
