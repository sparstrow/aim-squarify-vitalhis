# Standalone plan: moving off Clockify

Written 2026-12-25. Update the status table as steps ship.

## Goal
VitalHIS runs the clinic by itself: sessions, clients, prices, staff hours, client invoices (AR) and what the clinic owes therapists (AP). Clockify and the local invoicing app are then no longer needed.

## Decisions
| Decision | Choice |
|---|---|
| Codebase | One app on `main`. No second version, no long-lived standalone branch. |
| Database | The live database stays. A separate copy is only for rehearsals and is thrown away. |
| How we change over | A server switch that says where sessions are kept: Clockify (today) or VitalHIS. |
| Direction | One way. Once VitalHIS keeps the sessions, the sync must not run again. |
| Invoicing | Built into VitalHIS, so staff with the Accountant role can use it. The local invoicing app stays in use until the new one replaces it. The two can run side by side: VitalHIS won’t make an invoice that is already in Square. |
| Invoices are sent by | Square, as today. |
| Pay types | Some therapists are contractors, some are salaried employees. Contractors have pay rates per service, with a start date. |
| Salaried therapists | Their sessions show *Salaried* instead of a cost. |
| Pay days | Contractors are paid twice a month: the 15th and the last day. |
| Dyads | The therapist is paid 1.5 times the session's pay rate, for the shared time only. |
| Late cancellations on invoices | On a separate fee invoice, not on the therapy invoice. Looked at again once invoicing is fully in VitalHIS. |
| Late cancellation or no-show | The client is charged either way. The therapist is paid only for clinic work they do instead. |
| AP | What the clinic owes contractors. No supplier bills for now. |
| Staff access | Given once the owner is confident in the scheduling side. |

## Where Clockify is used today
| What | Today | Standalone |
|---|---|---|
| Booking, changing, deleting sessions | Saved to Clockify, then copied to our table | Saved to our table |
| New clients | Added in VitalHIS, which makes the Clockify project; or by the sync | Added in VitalHIS only |
| New therapists, services, prices | Only the sync creates them | Added in VitalHIS |
| Session amounts | Worked out by Clockify, filled in by the sync | Worked out by VitalHIS |
| Choices for status, session type and tags | Read from Clockify | Kept in VitalHIS |
| Supervision and admin hours | Clockify kiosk | Timer in VitalHIS |
| Invoices | Local app reads Clockify and creates them in Square | VitalHIS creates them in Square |
| Cost and profit | Clockify's "Show cost / Show profit" | Pay rates in VitalHIS |

All Clockify calls go through one interface (`ClockifyClient` in `apps/api/src/clockify/client.ts`). The demo clinic already replaces it with a stand-in that keeps sessions in its own database (`apps/api/src/demo/clockify.ts`). The standalone version starts from that idea.

## Rule while both modes exist
Every feature must work in both modes. A new feature reads sessions, clients, staff and prices from our own tables, and never calls Clockify except through `ClockifyClient`.

## Order
| Step | What | Works before the switch? | Status |
|---|---|---|---|
| 1 | Hide amounts; billable and non-billable hours | Yes | Built |
| 2 | Prices and session amounts in VitalHIS, compared with Clockify | Yes | Built, price editing moved to step 6 |
| 3 | Client invoices (AR) | Yes | Built. Needs the Square keys on the live server |
| 4 | Pay rates, cost and profit | Yes | Not started |
| 5 | What we owe therapists (AP) | Yes | On hold: the owner will decide the details when the clinic starts using it |
| 6 | Add clients, therapists, services and choice lists | Built early, turned on by the switch | Add client built (through Clockify until the switch); the rest not started |
| 7 | Staff accounts and the timer | Yes | Not started |
| 8 | Rehearse, then switch | – | Not started |
| 9 | Clean up | After | Not started |

Each step ships on its own, with tests, docs and a guide, before the next one starts.

---

## Step 1: Money on screen
- **Hide amounts:** one button in the top bar hides every dollar value in the app, for example while sharing a screen. It stays hidden in that browser until it's shown again. This is for display only. Who may see money at all is still decided by `billing.read` on the server. See [top-bar](top-bar/README.md#hide-amounts).
- **Totals on Appointments:** total hours, billable hours, non-billable hours and the billable amount, for whatever week or filter is chosen. See [appointments](appointments/README.md).

## Step 2: Prices and session amounts
Built: dated prices, amounts, the late cancellation percentage and the weekly check. See [amounts-check](amounts-check/README.md). First try, 2026-12-25, on a copy of the dev database (Oct 12 to Dec 28, about 4,100 sessions): 18 differed, 12 because the client has no price group and 6 late cancellations charged in full. No price differed.

**Prices**
- Price groups (Brampton, Mississauga) and their hourly rate per service are edited in VitalHIS. Clients with custom rates keep them.
- Each rate has a **start date**, so a price change doesn't alter earlier sessions.
- A client's profile lists only the services they take. The rate comes from their price group, or from their own custom rate when there is one.
- Until the switch, Clockify stays the source of prices and VitalHIS shows where the two differ. Editing them here is part of step 6, because the sync would overwrite a change today.

**Amounts**
- Amount = billed hours × the rate on the session's date. The rate and amount are saved on the session.
- Once a session is on a sent invoice, its amount no longer changes.
- **Late cancellations** are charged at a percentage of the normal rate. The percentage is a clinic setting, 50% today. This replaces the separate "Cancellation Fee" tasks, which exist only because Clockify couldn't charge half. Old sessions that used those tasks stay as they are.
- The existing [cancellation policy](cancellation-policy/README.md) still decides whether a cancellation is free, not billed or charged.

**Proof:** a weekly check page compares our amount with Clockify's for every session and lists the differences. Several weeks in a row with no unexplained difference is a condition for the switch.

## Step 3: Client invoices (AR)
Built: the weekly billing run from the local app, in VitalHIS. See [invoices](invoices/README.md). Not included yet: the local app’s customer page with balances and credit limits, and its spreadsheet export.

**Weekly run**
1. Choose the week. VitalHIS lists billable sessions not yet invoiced.
2. **Review:** time rounded to 15 minutes, possible duplicates, late cancellations, sessions with no price, clients with no Square customer. Each problem must be fixed or accepted.
3. **Prepare:** one invoice per client and discipline (ABA, OT, Speech, Respite), one line per service and date, with the title, description and due days from settings.
4. **Create drafts in Square**, check them, then send.
5. **Follow up:** paid, unpaid, overdue and credits, read back from Square.

**Improvements over the local app**
- Billed hours are kept on the invoice line. The session keeps its real time, so shortening a bill never changes the schedule or the therapist's hours.
- Clients are linked to their Square customer once, by id, not matched by name each week.
- Invoice lines are written directly with their name, hours and rate. No weekly list of product codes has to be created in Square.
- Each invoice has a fixed request key, so pressing the button twice or retrying can't create it twice.
- A session can be on only one live invoice.

**How a late cancellation appears on an invoice**
On an invoice of their own, as a fee: *Late cancellation or no-show fee - ABA Services (Clinic) - March 23 2026*. The therapy invoice doesn’t mention them. The family pays the same total as today.

**Rule:** an invoice line never says therapy was delivered when it wasn't. Whatever a session is called in Settings, a late cancellation or no-show is billed as a fee.

**Changing over**
1. Put the Square **test** keys on the server and make one week’s drafts there. No family is billed.
2. Put the real keys in. For a week the local app has billed, *Update from Square* shows its invoices next to ours, with both amounts.
3. When they match, bill the next week from VitalHIS and stop using the local app.

**Access:** new permissions to see, prepare and send invoices, given to Owner, Admin and Accountant by default. Never to Admin (no billing).

## Step 4: Pay rates, cost and profit
**Pay type**
- Each therapist's profile says **Contractor** or **Salaried**, with a start date, because people can move from one to the other.
- A salaried therapist has no service rates and isn't in the contractor pay run. Their sessions show *Salaried* instead of a cost, and totals say how many sessions have no cost, so profit isn't overstated without anyone noticing.

**Pay rates (contractors)**
- One hourly rate per therapist **per service**, with a start date. Supervision, admin hours and therapist assistant work are services too, so each has its own rate.
- A missing rate shows as *Pay rate missing*. It is never treated as zero.

**Dyads**
- One therapist with two clients at the same time is paid **1.5 × the session's pay rate once**, not once per client. For 2 hours at $30, that is $90 in total, not $60 or $120.
- The 1.5 is a clinic setting. VitalHIS already knows which sessions are dyads ([dyads](dyads/README.md)), and pay uses the same rule.
- When one session is longer than the other, only the shared time is paid at 1.5. The rest is paid at the normal rate. For a 3-hour and a 2-hour session at $30, that is 2 h × $45 + 1 h × $30 = $120.
- To show profit per client, a dyad's cost is split equally between the two sessions.

**Late cancellations and no-shows**
| What happened | Client | Therapist |
|---|---|---|
| The therapist came in and did clinic work instead | Charged as the cancellation policy says | Paid for the clinic work, for the time they did it |
| The therapist was told beforehand and stayed home | Charged as the cancellation policy says | Not paid |

- The cancelled session itself never pays the therapist. The clinic work is its own time entry (*Clinic tasks*, an internal service like Admin hours), linked to the cancelled session. So 3 cancelled hours with 1 hour of clinic work pays 1 hour.
- If one client of a dyad cancels, the other session is paid at the normal rate, because there is no shared time.
- A late cancellation with no clinic work entered is listed for a check before the pay run, so nobody is missed.

**Cost and profit**
- Cost = paid hours × pay rate. Profit = amount − cost. This is pay only, without rent, taxes or benefits, and the help text says so.
- Appointments gets the choice **Amount / Cost / Profit / Hidden**, with totals for the chosen filter.

**Access:** a separate permission for pay, Owner only by default. The owner can give it to an accountant on Roles & access. `billing.read` alone never shows pay. Every view and change is audited.

## Step 5: What we owe therapists (AP)
**On hold** until the clinic is ready to use it. What's below is the starting point, not a final design.

- **Contractors only.** Salaried employees are paid outside VitalHIS.
- **Two pay periods a month:** the 1st to the 15th, and the 16th to the last day. The pay days are a clinic setting.
- For each contractor: sessions, supervision, admin hours and clinic tasks, dyad pay and the total.
- **Check, approve, mark as paid**, with an Excel export for payroll. An approved period is locked, and a later correction goes into the next one.
- Until the timer exists, supervision, admin hours and clinic tasks come from the Clockify kiosk through the sync.
- VitalHIS works out and records what is owed. It doesn't send money or calculate payroll taxes.
- Supplier bills (rent, materials) are not included for now.

## Step 6: Adding people and services in VitalHIS
- **Edit prices:** a price group's prices and a client's custom rates, each with the day it starts. Changing a client's price group needs a start day too, so amounts already saved don't change.
- **Add client:** built, and on in live: name and template, saved in Clockify and here ([clients](clients/README.md)). At the switch `createProjectFromTemplate` stops calling Clockify and gives the client our own id, as the demo clinic already does. Contacts and services are added on the profile.
- **Add therapist** and **add service**, and edit the choices for session status, session type and tags.
- Before the switch the others stay off in live, because what isn't in Clockify can't be booked there. They're used in the demo clinic and the rehearsal copy.
- New records get our own made-up id in the existing `clockify_…` id columns (letters and numbers only, because booking refuses dashes), so existing features keep working.

## Step 7: Staff accounts and the timer
- Therapists sign in with their own account and see only their own sessions, as the Therapist role already does.
- **Timer:** choose a client and *Supervision*, or *Admin hours* or *Clinic tasks*, then start and stop. Clinic tasks can be linked to the cancelled session they replace. Only one timer can run at a time.
- **Forgotten clock-out:** a timer running longer than a limit (a clinic setting) is flagged. The person suggests the right time and a manager approves it.
- Before the switch, finished time is saved to Clockify like any other session, so the kiosk can be retired early.
- A therapist never sees prices, pay rates or other people's hours.

## Step 8: Rehearse, then switch
**Rehearsal**
1. Copy the live database to a separate, equally protected one. It holds real client data.
2. Remove the Clockify, Square, email and phone-alert settings from it, so it can't touch real sessions, bill a family or message anyone.
3. Turn the switch on and work through a normal week: book, change, cancel, make sessions ahead, timer, invoices, pay.
4. Compare the results with live. Fix, make a fresh copy and repeat until it's clean. Nothing from the copy is ever moved to live.

**Ready when**
- [ ] Amounts have matched Clockify for several weeks (step 2).
- [ ] Invoices are sent from VitalHIS (step 3).
- [ ] Nobody uses the kiosk or Clockify's reports any more.
- [ ] A full rehearsal has passed.
- [ ] A database backup has been restored successfully as a test.
- [ ] The health-privacy agreement with the database and server hosts is settled. VitalHIS will be the only record.

**Switch day**, at the start of a week, after the last week is invoiced:
1. Ask everyone to stop making changes. Back up the database.
2. Run one last sync over the **whole history**. The regular one looks back only 60 days by default.
3. Compare session counts, hours and amounts per month with Clockify.
4. Turn the switch on and the sync off. Make Clockify read-only.
5. Book, change and cancel one test session.

**Protection:** once VitalHIS keeps the sessions, the server refuses to run the sync, even by hand. Otherwise the sync would mark every session missing from Clockify as removed.

**Going back** means first copying the sessions made since the switch into Clockify. Decide within the first week. Keep Clockify read-only for at least one full billing period.

## Step 9: Clean up
After the first full billing period: remove the sync and the Clockify settings, rename the `clockify_…` tables and columns, and update the help texts, guides and procedures that mention Clockify. The local invoicing app is archived.

---

## To decide
None of these block steps 1 and 2.

| # | Question | Planned unless you say otherwise | Needed for |
|---|---|---|---|
| 1 | How should late cancellation fees be worded? | A separate fee invoice at 50% | Later, once invoicing is fully in VitalHIS |
| 2 | Is the 50% the same for every service? | Yes, one percentage in Settings | Built that way in step 2 |
| 3 | Which rate pays for clinic tasks after a cancellation: the cancelled session's, or the admin rate? | Open. The owner will decide when AP is used | Step 5 |
| 4 | On pay day, are sessions up to and including that day paid? | Yes | Step 5 |
| 5 | May an accountant see pay rates? | Only when the owner gives the permission | Step 4 |
| 6 | Must clocking in happen at the clinic (a shared tablet), or on any device? | Any device, own account | Step 7 |
