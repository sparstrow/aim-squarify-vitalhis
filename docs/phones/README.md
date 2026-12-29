# Phones

## Overview
Every page works on a phone (checked at 390 and 360 px wide). Below Tailwind's `md` (768px) the layout changes; from 768px up it is the desktop layout.

- **Tables become cards** (`RowCards`, `components/data-table/row-cards.tsx`): the title column on top, a badge beside it, the other visible columns as labelled values. Same cells, selection, groups and columns (Display) as the table. `PhoneSort` replaces the sortable headers.
- **Toolbars fold**: search and Filter stay; the rest sits behind **More**, **Options** or **Key** (`PhoneMore`, `components/phone-more.tsx`). From `md` up its children are in the row as usual. On the calendars Filter opens as a sheet from the bottom (`sheetDone` on `FilterMenu`), and [every calendar has the same toolbar](../calendar/README.md#toolbar).
- **Calendar**: week views show one day at a time, picked from a strip of seven days (`components/calendar/day-strip.tsx`); Staff and Client view list people with that day's sessions. Month shows dots, and a tap opens the day. The Schedule's Day view still scrolls sideways, one column per therapist.
- **Profiles** (client and staff) have a short header: name, status and the flags or booking badges, with the tabs right under it. What a wider screen has under **All details** is on a **Details** tab (`?tab=details`, `components/profile-details.tsx`) that exists on phones only; on a wider screen that link opens Overview.
- **Roles & access** stays a grid with its first column fixed.
- **Panes, sheets and dialogs** fill or fit the screen and scroll inside. Forms are one column.
- **Fingers**: controls are at least about 36–40px high and the ⓘ has a 44px touch area. Fields use 16px text so iOS doesn't zoom in. These rules are in `index.css` and apply only to touch screens under 768px.

## Building a page
Use `max-md:` classes for phone-only changes, or `usePhone()` (`lib/use-media.ts`) when the markup differs. `pages/clients.tsx` is the pattern for a table page. Check at 360px that the page doesn't scroll sideways (a grid needs `grid-cols-1` or `min-w-0` children).

## Data model
None.

## API
None.

## Access & audit
Unchanged: the same requests and permission checks as on a computer.

## Notes
- The choice is by window width, so a narrow window on a computer gets the phone layout too.
- A phone held sideways is usually wider than 768px and gets the desktop layout.
