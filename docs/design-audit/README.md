# Design audit: screen space and finding things

Status: audit done, mockups drawn. Built so far: **calendars fitted to the hours with sessions** ([calendar](../calendar/README.md#hours-shown)), the **one-row top of client, staff and program pages** and the **client and therapist Overview** ([clients](../clients/README.md#client-profile-clientsprofile)). Each other step is built only once it is approved.

## Overview
Every page was opened in the demo clinic at three sizes: large screen (1918 × 889), small laptop (1366 × 625) and phone (390 × 780). 27 serious and 13 medium problems were found. Most come from six shared causes.

### What is in view when a page opens

| Page | Large | Laptop | Phone | Proposed (laptop) |
|---|---|---|---|---|
| Client, Recurring sessions | 2 of 3 | 0 of 3 | 1 of 3 | 3 of 3 |
| Client, Schedule | 2 of 3 | 0 of 3 | 1 of 1 | 3 of 3 |
| Therapist, Recurring sessions | 5 of 7 | 0 of 7 | 2 of 7 | 7 of 7 |
| Therapist, Schedule | 7 of 7 | 0 of 7 | 0 of 1 | not drawn |
| Calendar, by staff | 22 of 43 | 15 of 43 | 2 of 7 | 30 of 43 |
| Appointments, rows | 13 of 43 | 6 of 43 | 0 full cards | 12 of 43 |
| Program page, dates | 0 of 5 | 0 of 5 | 0 of 5 | 5 of 5 |
| Menu, links | 19 of 19 | 12 of 19 | 14 of 19 | all, grouped |

## Shared causes and fixes

| Cause | What happens | Fix |
|---|---|---|
| The top of every profile is too tall | The menu bar, page title, facts and tabs take 367 to 390 pixels of a 625-pixel laptop screen before any content starts. | One row: name, status, next session, contact. Everything else opens under All details. |
| Calendars always draw 7 AM to 8 PM at a fixed height | Early empty hours fill the screen and the afternoon falls below it, with nothing to say so. This is the hidden Monday session in your screenshot. | Fit the hours that hold sessions into the space there is. If something still can’t fit, a marker names it: “1 more below, 3 PM”. |
| Stacked rows of buttons with empty middles | The band you circled is one of three rows above the calendar, each holding one or two things. | One toolbar row. Rarely used controls move into the ⋯ menu. |
| Tables are wider than a laptop | Appointments is 2,344 pixels wide in a 1,268-pixel space, so Warnings is off the right edge. | Columns that fit, with the reason for each warning in words. The rest stay under Display. |
| The menu is a flat list of 19 links | On a small laptop the last 7 are cut off with no hint, including Staff and Time off, which had 4 requests waiting. | Twelve labelled entries that open into groups, with the waiting counts always in sight. On phones, a bar at the bottom. |
| Phones get the desktop page, stacked | Appointments is 26 screens long on a phone, and one appointment takes more than half a screen. | Compact rows of about 60 pixels, grouped by day, with controls big enough to tap. |

Where they live in the code:

- Profile header: `ProfileHeader` in `pages/client-profile.tsx` and `pages/staff-profile.tsx`, and the spacing in `components/app-shell.tsx`.
- Calendars: `hourSpan` and the fixed hour height in `components/calendar/time-columns.tsx`; `components/schedule/person-recurring.tsx`, which also never scrolls to the first session or switches to one day on phones.
- Tables: the default columns in `pages/appointments.tsx` and the phone cards in `components/data-table/row-cards.tsx`.
- Menu: was a flat link list; since 2026-12-29 the grouped menu and phone bar in `components/app-menu.tsx`.
- Phone tabs: `section-tabs.tsx` only scrolls to the open tab when it changes, not when the tabs finish loading.

## Findings by page

### Client profile

| Level | Page | What goes wrong | Fix |
|---|---|---|---|
| Serious | Overview | Appointment warnings start below the screen on laptops and phones | Warnings beside the Summary |
| Serious | Schedule and Recurring sessions | No session is in view on a laptop, and the page and the calendar scroll separately | Fitted calendar, one scroll |
| Serious | Recurring sessions | On a phone, five days are squeezed side by side and cut off | Days listed one under another |
| Serious | Goals and Services | Speech and a service with no therapist are below the screen | Shorter header, tighter blocks |
| Serious | Preferences | On a laptop, Save and “Not saved yet” are below the screen, so a change is easy to lose | Save bar that stays in view |
| Serious | Preferences | On a phone, Therapists to avoid is below the screen | Put it first |
| Serious | Proposal | Start a proposal is cut off on a laptop | Shorter header; button at the top |
| Medium | Billing | Text reads “Clockify rates match .” with the name missing | Show the price group, or a different sentence |
| Medium | All tabs | On a phone the open tab can be scrolled out of sight | Scroll to it once the tabs finish loading |

### Therapist profile

| Level | Page | What goes wrong | Fix |
|---|---|---|---|
| Serious | Overview | No warning is in view at any of the three sizes | Same layout as the client Overview |
| Serious | Schedule and Recurring sessions | 0 of 7 sessions in view on a laptop | Fitted calendar |
| Serious | Availability | No day of the week is in view on a laptop: three rows of controls come first | One toolbar row |
| Serious | Clients | Clients to avoid sits under the whole caseload on a phone | Put it first |
| Medium | Services | Two empty date boxes on every service make each row 97 pixels tall | Show dates only when set |
| Medium | Access | On a phone the open tab is off the edge | Scroll to it |

### Calendar

| Level | Page | What goes wrong | Fix |
|---|---|---|---|
| Serious | Week | Late-afternoon sessions are below the screen while 7 to 9 AM is empty | Fitted hours |
| Serious | Week | On a laptop, narrow one-hour sessions show a time and no client name | Name first, on every card |
| Serious | Phone | Six rows of controls take more than half the screen | Day strip, one switch, then sessions |
| Serious | By client | Clients with nothing booked fill the top | Show clients with sessions first |
| Medium | By staff | Two empty weekend columns take about a quarter of the width | Narrow days off |

### Lists

| Level | Page | What goes wrong | Fix |
|---|---|---|---|
| Serious | Appointments and Weekly recurring sessions | Warnings is off the right edge on a laptop | Columns that fit; reasons in words |
| Serious | Appointments and Weekly recurring sessions | 26 and 18 screens long on a phone | Compact rows grouped by day |
| Serious | Program page | The coming dates start far below the screen at every size | Dates first, details beside them |
| Serious | Services | Price groups push the table down to 3 rows on a laptop | Fold price groups into one row |
| Medium | Clients and Staff | Tall cards show 5 people on a laptop | Table by default; cards still a click away (built) |
| Medium | Slot Finder | The form leaves room for one or two results on a laptop | Form in one row |
| Medium | Sick-day cover | Two boxes take a 160-pixel card | One toolbar row |

### Billing, time off and messages

| Level | Page | What goes wrong | Fix |
|---|---|---|---|
| Serious | Amounts check | Dollar amounts are cut off on a phone | Let the table fit |
| Serious | Amounts check | The sessions that differ are below the screen | Put them beside the weeks |
| Serious | Time off | New-hours requests that affect booked sessions sit below the first list | Two columns, or a count at the top |
| Medium | Invoices | Only 3 invoices fit on a laptop | One row per invoice |
| Medium | Chat | Opens to an empty panel with 5 unread messages waiting | Open the latest unread one |
| Medium | Notes and Notifications | Filters and long descriptions take the top half of a phone | One filter button |

### Settings, guides and Home

| Level | Page | What goes wrong | Fix |
|---|---|---|---|
| Serious | Scheduling rules | 4 to 6 screens long with no way to jump to a section | Compact rows and jump links (built, on every long settings page) |
| Serious | Roles and access | 86 rows of checkboxes, and the role names scroll away | Keep the headings and Save in view (built) |
| Serious | Knowledge center | The list of 82 guides can’t be scrolled by itself, so later ones are out of reach beside a guide | Its own scroll |
| Serious | Home | The first page after signing in says “Nothing here yet” | Removed: the app opens on the calendar |
| Serious | Scheduled jobs | On a phone, the time reads “01:00 A” | Wider time box (built) |
| Medium | Audit log | IP address is cut off on a laptop | Tighter columns (built) |
| Medium | Scheduling procedures | 9 screens long on a phone with no search | Search and jump links |

## Suggested order of work

1. **Profile header and fitted calendars** (built). Fixes your screenshot on client and therapist profiles, and the main Calendar.
2. **Lists that fit.** Appointments, Weekly recurring sessions, Clients, Staff, Invoices, with warning reasons in words.
3. **The menu** (built). Grouped menu on computers, bottom bar on phones.
4. **Phone pages.** Compact rows and the day-by-day calendar.
5. **Settings** (built), **programs and the rest.** Including the small cut-off texts above, which can also go in with step 1.

## Rules for new pages
- Something that can't fit must say so ("1 more below, 3 PM"); never let a page look empty when it isn't.
- One toolbar row above the content. Rarely used controls go in the ⋯ menu.
- Warnings show their reason in words, in view on a 1366-pixel laptop.
- No text under 12 pixels; touch targets of at least 44 pixels on phones.
- Check each page at the three sizes above before it ships.

## Notes
- Data model, API, access and audit: no change.
- The mockups are kept outside the repository. Home was removed on 2026-12-29; the app opens on the calendar.
