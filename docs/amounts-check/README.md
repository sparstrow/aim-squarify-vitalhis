# Amounts check

## Overview
Step 2 of the [standalone plan](../standalone-plan.md). VitalHIS works out each session's amount from its own prices, and `/amounts-check` compares it with Clockify's, week by week. It proves the amounts before the clinic leaves Clockify. Until then Clockify's amounts are the real ones, everywhere in the app.

**How an amount is worked out** (`apps/api/src/lib/pricing.ts`, `priceSession`)
- Hours × the price per hour on the session's day (clinic time zone), rounded to the cent. Hours are the real ones: nothing is rounded to 15 minutes here.
- The price comes from the client's price group, or from their own rates when they're on Custom rates. It's the group they're on **now**.
- Not billable, or an internal service: nothing.
- **Late cancellation:** the percentage in Settings → Cancellations → *Late cancellation charge* (50 by default, `statusBilling.latePercent`), for every service, whether or not the cancellation policy is on. A session is late when it's
  - on a *Cancellation Fee* service: the normal price is that of the service it stands for (the fee list in Settings). If it stands for several, the one the client takes; if their prices still differ, it can't be told;
  - or on its normal service with a late status, or a late tag from before the status field.
- A fee service that isn't in the fee list, or whose normal service has no price, uses its own price.

**Dated prices:** when the sync sees a new price, it counts from that day, and earlier sessions keep the old one. The first price ever seen counts from the beginning. A service's details show since when and what it was. If a price is changed in Clockify for past sessions too, those weeks show *Different price*.

**The page**
- The last 8 weeks, Monday to Sunday, this one included: sessions, both totals, and how many to check. *Matching weeks in a row* counts back from last week.
- Under it, the picked week's sessions that differ, by reason, with what usually fixes it. Clicking one opens its details.

| Reason | When |
|---|---|
| No price group | The client has none |
| No price for this service | Their group, or their custom rates, has none that day |
| No service | The session has no service |
| Fee for which service? | See above |
| Late, charged in full | A late cancellation on its normal service, at the full price in Clockify |
| No amount in Clockify | Billable, with a price here |
| Different price | Anything else |

A cent apart counts as the same. A session with no price here that is free in Clockify isn't a difference. Sessions booked or changed here and not synced since are *waiting*, not compared. Running timers are left out.

**New sessions:** a session booked in VitalHIS, or moved to another client or service, shows our own amount straight away. The next sync replaces it with Clockify's.

## Data model (`apps/api/migrations/0097_service_prices.sql`)
- `service_prices`: `price_group_id` or `client_id`, `service_id`, `starts_on` (null: from the beginning), `rate_cents` (null: no price from that day), `currency`. Client rows are PHI. Written by the sync (`recordPrices`), only when something changed. `price_group_rates` and `client_rates` stay the copy of Clockify as it is now.
- `clinic_settings.status_billing.latePercent` (0–100, default 50).
- The comparison is never stored.

## API
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/amounts-check` | `billing.read` and `appointments.read` | `{ weeks: [{ from, to, sessions, clockifyCents, vitalhisCents, differences, waiting }], currency, matchingWeeks, latePercent }` |
| GET | `/api/amounts-check/weeks/:monday` | the same | `{ week, differences: [...] }`. 400 when the date isn't a Monday |

`GET /api/services/catalog` also returns `priceChanges` per service (`billing.read`).

## Access & audit
- Both reads write `amounts_check.viewed` with counts only (`{ weeks, sessions, differences }`).
- Amounts follow [Hide amounts](../top-bar/README.md#hide-amounts).
- The assistant can look at it (`view`: `amounts_check`, `amounts_check_week`), and so can Ask VitalHIS.

## Notes
- Prices are still changed in Clockify. Editing them here comes with step 6 of the plan, because the sync would overwrite them today.
- Nothing about scheduling changes, so no appointment warnings and no scheduling procedure are affected.
