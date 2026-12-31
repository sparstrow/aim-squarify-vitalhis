# Invoices

## Overview
Step 3 of the [standalone plan](../standalone-plan.md): the weekly billing run of the local invoicing app, in VitalHIS (`/invoices`). A week's billable sessions become one invoice per client and invoice group (ABA, OT, SLP, RC). They're made as drafts in Square, checked, then sent from here. Works the same before and after the switch away from Clockify, because it only reads our own tables.

**The run**
1. Pick the week (last week by default). **Ready to invoice** lists what the sessions make (`apps/api/src/lib/invoicing.ts`, `buildWeek`), worked out each time the page is opened.
2. **Link clients** to their Square customer, once per client. When exactly one customer has the same name it's suggested; nothing is saved until Save.
3. **Make drafts.** Nobody is emailed.
4. **Send.** Square emails the families.
5. **Update from Square** reads back what was sent, paid, cancelled or refunded. *Drafts and unpaid* lists every week.

**What an invoice holds**
- Time is rounded to the nearest 15 minutes (a setting) on the invoice only. The session keeps its real time.
- One line per service, day and price: *ABA Services (Clinic) - March 23 2026*, hours × the session's hourly price (Clockify's, or ours until the sync has read the session).
- Title, due days, line names and the text on the invoice come from Settings → Invoices. The titles are the same as the local app's.

**The Session Status decides** (`billedAs`). Tags only count for a session without a status, from before the field.

| Status (lists in Settings → Cancellations and Clockify names) | Invoice |
|---|---|
| Completed | Billed |
| Late cancellation, no-show | Late fee invoice |
| The free late cancellation, not-billed statuses, therapist time off, other cancelled ones | None, even when marked billable |
| Unconfirmed | Held under **Review first** |
| A status in none of the lists | Held under **Review first** |
| Completed or late, but a tag that says something else (*Holiday*, *Waive off*, *Paid*…); Completed on a cancellation fee service | Held under **Review first** |

**Review first** opens the session beside the page, where the status is changed with the usual free cancellation tick box and pop-up. The list is worked out again after the save. A held session never stops the client's other sessions.

**Late cancellations and no-shows**
- They go on an invoice of their own (`kind = 'late_fees'`), with the line *Late cancellation or no-show fee - …*, one price and no therapy hours. The family pays the same total as before. Nothing is ticked by default.
- They are never written as a therapy session, whatever the settings say: an invoice must not say therapy took place when it didn't.
- A session counts as late by its status. Without a status, by its tag or a cancellation fee service. On its normal service it costs the late percentage from Settings → Cancellations; on a fee service, that service's own price.
- A session cancelled any other way is on no invoice, even when it's marked billable.

| To check | Can be accepted? |
|---|---|
| No price; Service not set up; Not linked to Square | No: fix it first |
| Possible duplicate (same client and service, overlapping times); Free one not used (a late fee while the client has a free late cancellation left that month, counted as when a status is saved); Already has an invoice (made here, this week and group) | Yes, by ticking it |

**Not on an invoice** lists billable sessions that were left out and why: no client, a status or service that isn't billed, a tag when there is no status, not ended yet, too short after rounding. *Never invoice this client* leaves a client out of every week. It also names late ones marked non-billable, because no fee is charged for them.

**Billing twice is prevented by**
- a session being on one live invoice at most (unique index);
- request keys made from our invoice id, so trying again after no answer from Square can't make a second one;
- looking in Square, right before a draft is made, for a live invoice with the same customer and title that VitalHIS didn't make. The local app's invoices are found this way, so the two can be used side by side for a while. *Update from Square* also shows such invoices next to ours, with both amounts.

**Other checks:** the server works the invoice out again and refuses if the amount isn't what the person saw. If Square's total differs (an automatic tax, say), no invoice is made. A draft whose amount was edited in Square can't be sent from here. A session changed after its invoice was made is flagged, and sending such a draft needs a second look.

## Setting it up
`SQUARE_ACCESS_TOKEN` and `SQUARE_LOCATION_ID` together, and `SQUARE_ENVIRONMENT` (`sandbox` by default, or `production`). `production` is refused unless `NODE_ENV=production`, so a developer copy can't bill a family. Without the keys the page works, but drafts can't be made. Sandbox and production links and invoices are kept apart. Square is reached only through `SquareClient` (`apps/api/src/square/client.ts`); the demo clinic has a stand-in.

## Data model (`apps/api/migrations/0100_invoices.sql`)
- `client_square_customers`: client and environment → Square customer id. PHI.
- `clients.invoiced`: false means never invoiced.
- `invoices`: client, environment, kind, group, week, title, text, due date, totals, status, Square ids. PHI. `deleted_at` is set when Square refused to make it.
- `invoice_lines`: what was billed. Never changed afterwards.
- `invoice_sessions`: the sessions on it, as they were then. `released_at` is set when the invoice is cancelled, so they can be billed again.
- `clinic_settings.invoicing` (`packages/shared/src/invoices.ts`).

| Status | Square |
|---|---|
| Not finished (`creating`) | No answer yet: *Try again* or *Cancel this invoice* |
| Draft | `DRAFT` |
| Sent | `UNPAID`, `SCHEDULED`, `PAYMENT_PENDING`, `FAILED` |
| Partly paid, Paid, Refunded, Cancelled | `PARTIALLY_PAID`, `PAID`, `REFUNDED` or `PARTIALLY_REFUNDED`, `CANCELED` or deleted |

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/invoices/weeks/:monday` | `invoices.read` | `{ from, to, square, proposed, invoices, leftOff, notInvoiced }` |
| GET | `/api/invoices?show=open\|all` | `invoices.read` | Drafts and unpaid, or everything (newest 500) |
| POST | `/api/invoices/check` | `invoices.read` | `{ week? }`. Reads Square; returns invoices made elsewhere for that week |
| GET / PUT | `/api/invoices/customers` | `invoices.prepare` | `?week=`; body `{ links: [{ clientId, customerId }] }` |
| PUT | `/api/invoices/clients/:id` | `invoices.prepare` | `{ invoiced }` |
| POST | `/api/invoices` | `invoices.prepare` | `{ week, clientId, kind, group, expectedCents, accept }`: one draft |
| POST | `/api/invoices/:id/retry`, `/cancel` | `invoices.prepare` | A draft is deleted in Square, a sent one cancelled. Refused once something is paid |
| POST | `/api/invoices/:id/send` | `invoices.send` | `{ acceptChanges }`. A due date that has passed is moved first |

## Access & audit
- New permissions `invoices.read`, `invoices.prepare`, `invoices.send`: Owner, Admin and Accountant by default, never Admin (no billing). Admin has them because someone can only give a role whose permissions they hold, and admins invite accountants.
- Audited: `invoices.viewed`, `invoices.customers_viewed`, `invoices.customers_linked`, `invoices.client_setting_changed`, `invoices.square_checked`, `invoice.created`, `invoice.create_failed`, `invoice.sent`, `invoice.cancelled`. Ids, counts and Square's error codes only.
- Square gets the customer id, the title, the text and the lines: no therapist names or session notes.
- Ask VitalHIS can read this page for people who can open it. The assistant connector can't: its keys don't carry invoice permissions, and giving them is the owner's decision.

## Notes
- Still only in the local app: the customer page with balances and credit limits, and the spreadsheet export.
- Nothing about scheduling changes, so no appointment warnings and no scheduling procedure are affected.
- Payments and refunds are recorded in Square, not here.
