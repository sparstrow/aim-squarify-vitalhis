# Discounts

Source: `ui_kits/vitalhis_app/pages/Discounts.jsx` + `pages/BillingKit.jsx` ·
Routes: `discounts` (Line discounts), `discounts.invoice` (Invoice discounts),
`discounts.coupons` (Coupons), `discounts.referrals` (Referrals). All four are
tabs (`SectionTabs`) on one "Discounts" screen; sidebar sub-pages jump to the
matching tab and tab clicks push the matching route (Appointments pattern,
`onNavigate` prop).

## Overview

Four **deliberately separate** discount mechanisms, each with its own effective
dates and lifecycle status. Keeping them distinct (rather than one "discount"
table) mirrors how a clinic reasons about them and keeps the invoice pipeline
unambiguous.

| Mechanism | Trigger | Scope |
| --- | --- | --- |
| **Line discount** | automatic, when the service/category is on an invoice | a service or category |
| **Invoice discount** | automatic, when the subtotal crosses an amount band | a discount group (or all clients) |
| **Coupon** | manual, a code entered at checkout (**one per invoice**) | all / category / service / package |
| **Referral** | attribution — a client refers a new client | the referrer and/or the new client |

## Screens & states

Each list view has status filter `Tabs` (All / Active / Scheduled / Expired),
computed live from `effStatus` (`useStatusFilter`).

### Line discounts (`LineDiscountsView`, default)

Table: name, applies-to (service/category target), amount (`% off` or `$ off`),
effective range, status. Add/edit via `LineForm` (scope, target, kind
percent/amount, value, status, dates).

### Invoice discounts (`InvoiceDiscountsView`)

Card grid; each policy shows its discount group and its **amount bands**
(`TierBar`: e.g. `$500–$1000 · 5%`, `$1000+ · 10%`). This is the "multiple
invoice discount" requirement — a policy holds **multiple tiers**; the highest
matching band wins. Add/edit via `InvoiceForm` (group, status, dates, a dynamic
tier editor — from/to/pct rows, "To" empty = "and above").

### Coupons (`CouponsView`)

Stat row (active / total redemptions / expired). Table: mono code, campaign,
discount, applies-to, redemptions (`used / limit`, `∞` if unlimited), status.
Add/edit via `CouponForm` (code, name, kind, value, scope + target, usage
limit, status, dates).

### Referrals (`ReferralsView`)

A compliance advisory banner, then reward-policy cards (referrer reward +
new-client reward, each percent/amount), and a **referral activity ledger**
(referrer → new client, reward, date, issued/pending). Add/edit reward via
`ReferralForm`.

## Data model (`data.jsx`; store in `Discounts.jsx`)

```
LineDiscount:     { id, name, scope: all|category|service|package, targetId,
                    kind: percent|amount, value, status, from, to, note }
InvoiceDiscount:  { id, name, group: 'all'|discountGroupId, status, from, to,
                    tiers: [{ id, min, max (null = ∞), pct }], note }
DiscountGroup:    { id, name, desc, clients: clientId[] }
Coupon:           { id, code, name, kind: percent|amount, value,
                    scope: all|category|service|package, targetId,
                    from, to, usageLimit (0 = ∞), used, status, note }
ReferralReward:   { id, name, status, from, to,
                    referrer: { kind, value }, referee: { kind, value }, note }
ReferralEvent:    { id, rewardId, referrer: clientId, referee: clientId,
                    date, status: issued|pending }
```

## Interactions & business rules

- **Permission gating**: line and invoice discounts only apply where the service
  ∧ its resolved rate card both allow them — `lineDiscountAllowed` /
  `invoiceDiscountAllowed` in BillingKit (most-restrictive-wins). The Rates
  Price list shows these flags per service.
- **Order of operations** (the pipeline a real invoice must follow):
  1. resolve unit rate (`resolveRate`) · 2. line discount (if allowed) ·
  3. coupon (one per invoice) · 4. sum → subtotal · 5. invoice tier discount
  on subtotal (`invoiceDiscountPct`, if allowed & band met) · 6. referral
  credit · 7. tax on discounted amounts (`taxRateFor`) · 8. total.
- **Invoice tier selection**: `invoiceDiscountPct(subtotal, discountGroupId)`
  scans every active policy for the client's group (plus `all`) and returns the
  single highest matching `pct` — tiers do not stack.
- **Coupons**: one per invoice (an intentional constraint that avoids stacking
  bugs); `usageLimit` 0 means unlimited.
- **Compliance**: the referrals banner is advisory only. Referral / prompt-pay
  rewards have real legal limits in healthcare (anti-kickback, usual-and-
  customary) — the app does not encode that law; the practice decides.

## Persistence

`localStorage` key **`vitalhis_discounts_v1`** — `{ lineDiscounts,
invoiceDiscounts, coupons, referrals, events, groups }`, seeded from `data.jsx`.
As with Rates, the store mirrors each collection back onto its `window.*` seed so
the BillingKit engine sees edits.

## Backend / build notes

- A real backend applies these through the invoice engine (BillingKit), not the
  screens. `used` on a coupon is a demo counter — a real system increments it
  transactionally on redemption and enforces `usageLimit` server-side.
- `DiscountGroup` membership is stored on the group here; a real schema likely
  references a `discountGroupId` per client and evaluates the group server-side
  (same note as segments in `docs/clients`).
- `ReferralEvent` is a minimal ledger; a real build ties issuance to actual
  account credit on the referrer's balance and to the new client's first
  invoice.
- A **global discount cap** (total discount ≤ X%) is recommended as a safety
  rail before this goes live — not yet modeled.
