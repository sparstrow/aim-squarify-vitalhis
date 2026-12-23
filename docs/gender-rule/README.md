# Gender rule

## Overview
Clinic-wide rule: **a male therapist isn't booked with a female client.** A switch on [Settings](../settings/README.md) → Scheduling rules (**No male therapists for female clients**), **on by default**.

- **Gender** (Female, Male or Not set) is set by hand on the client's profile, the staff profile's Overview tab, or for many clients at once in the Clients list's bulk edit. It is never guessed from a name. **Not set = not checked.** Settings counts the people not set and links to them; both lists have a Gender filter.
- **New pairs are refused**, like the avoid list: booking, editing a session, the therapist assistant, recurring sessions, drafts, proposals, programs, *Make sessions ahead*, publishing a draft.
- **Existing sessions stay and are flagged** "Male therapist with a female client": appointments (details and *Has warnings*), calendar outline, drafts, recurring sessions, programs. A draft or recurring session with the pair isn't published or made until its therapist is changed.
- **Easier scheduling:** with a female client picked, the booking form moves male therapists to a disabled group at the end; the Slot Finder puts them under *Can't*; proposals never suggest them.
- **Pop-up before saving:** turning the rule on, setting a therapist to male or a client to female lists the sessions ahead it affects (booked, with those inside the notice hours called out, drafts, recurring, programs) and who they're for. Booked sessions can be **kept** or **deleted from Clockify**; the list is checked again before deleting. There is no "cancel" choice: the cancellation statuses mean the *client* cancelled, which would count towards fees.
- Switching the rule off stops the checks; genders are kept.

States: the selects show a saving state and errors as toasts; without the edit permission the gender is read-only.

## Data model (`0074_gender_rule.sql`)
- `staff.gender`, `clients.gender`: `'female'`, `'male'` or null (not set).
- `clinic_settings.gender_rule boolean NOT NULL DEFAULT true`.
- Shared: `packages/shared/src/gender.ts`; warning kind `gender_rule` in `schedule.ts`; Slot Finder hard problem and publish error `gender_rule`.
- Server: `apps/api/src/lib/gender-rule.ts` (one SQL condition, `genderBlockedSql`, used everywhere).

## API
| Route | Permission | Does |
|---|---|---|
| `PUT /api/staff/:id/gender` `{ gender }` | `staff.edit` | Set or clear it. Returns the gender and how many sessions ahead are now flagged. |
| `PUT /api/clients/:id/gender` `{ gender }` | `clients.edit` | Same for a client. |
| `POST /api/gender-rule/preview` `{ change, id / ids }` | `users.manage` + `settings.access`, `staff.edit` or `clients.edit`, by change | What a change would flag: counts, the pairs (only with both `staff.read` and `clients.read`), and the people not set. |
| `POST /api/gender-rule/for-client` `{ projectId }` | `appointments.create` or `appointments.edit` | The therapists the booking form greys out for this client (ids). |
| `POST /api/clients/bulk-update` `{ gender }` | `clients.edit` | Many clients at once; the result has `flagged`. |

A refused pair is `409 gender_rule` on every booking, recurring, draft, proposal and program route. Deleting booked sessions uses the existing `POST /api/appointments/bulk-delete`.

## Access & audit
- A client's gender is PHI: only returned by routes that need `clients.read`. The booking form gets therapist ids, not the gender.
- Audit: `gender_rule.previewed`, `gender_rule.checked`, and the staff / client update events, with ids and counts only, never the gender.

## Notes
- The rule is one-way: a female therapist with a male client isn't checked.
- **Not built:** a family's own request for a therapist of one gender (a per-client preference).
- Guide: "Keep male therapists off female clients' schedules" (`gender-rule`). Tests: `apps/api/test/gender-rule.test.ts`, plus refusal cases in the programs, proposals, standing and appointment-edit tests.
