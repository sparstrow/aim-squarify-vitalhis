# Top bar

## Overview
On desktop (`md` and up), a fixed 56px (`h-14`) bar sits above `main`, to the right of the sidebar, with `bg-background` and a bottom border. Phones keep their existing header unchanged (menu button, Ask VitalHIS, notification bell; the drawer keeps its account menu).

- **Left — breadcrumb:** shows where you are, starting with **VitalHIS** (links home) and ending with the current page (`aria-current="page"`).
  - Home shows `VitalHIS > Home`.
  - Sub-pages add a level with parent crumbs as links: `Calendar > Staff view` / `Client view`, `Clients > Client profile`, `Staff > Staff profile`, and `Settings > <page>` (for any settings page).
  - Never shows a client's or staff member's name (PHI stays out of the shell).
- **Right — controls (in order):**
  - On a client or staff profile only, before the rest: **Prev** / **Next** (`profile-pager.tsx`), see [Previous and next](../clients/README.md#previous-and-next-on-a-profile).
  1. **Search pages…** button (`Ctrl K`, or `⌘ K` on Mac): opens the existing command palette. Finds pages only (does not search records).
  2. **Keyboard shortcuts** icon button (`Command` icon): opens the existing shortcuts dialog.
  3. **Light/dark toggle** icon button: switches theme.
  4. **Notification bell:** the existing bell, icon variant.
  5. **Account button:** initials, name, role line (role only if `users.manage`, else email), and chevron; opens the existing account menu (theme, sign out) downwards, aligned right.
- **Narrower desktops (below `lg`):** **Search pages…** shrinks to an icon button and the name/role text beside the initials hides and Prev / Next become arrows (their “3 of 14” count shows from `xl`), so nothing overflows at 768px with the sidebar pinned.
- **Sidebar foot:** on desktop the bell and account button move out of the sidebar foot into the top bar; **Ask VitalHIS** and **Settings** stay in the sidebar foot.

The component is `apps/web/src/components/top-bar.tsx`.

## Data model
None.

## API
None new. Uses the existing session, notification bell and command palette data.

## Access & audit
- Breadcrumb labels are static page names and never include client or staff names.
- The role line under the user's name is shown only when the user has `users.manage`; everyone else sees their email.
- No new routes or audit events.

## Notes
- Knowledge guide: "Use the bar at the top" (`top-bar`).
