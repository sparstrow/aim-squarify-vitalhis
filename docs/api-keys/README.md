# API keys

## Overview
An API key lets a trusted program, such as the clinic's AI assistant, use the API as one named account, without a password or a browser session. It's meant for entering recurring sessions, bookings and cancellations that arrive by email, so the scheduling team doesn't have to type them in.

- A key belongs to an **account**. Use a dedicated one (for example "Claude assistant"), so everything the program does is in the audit log under that name.
- A key carries a **list of permissions** and can only use those, and never more than the account's role allows right now. The list can only hold what the assistant needs (see sessions, book, edit and delete sessions (this covers cancelling, through Session Status), plan schedules (recurring sessions and drafts), see and edit clients, see staff, services and locations, change therapists' hours and scheduling details, see and set whether a session is billable) and, to look at only, dollar values, time off requests, Settings and the audit log. Never changing Settings, users or prices, and never exports.
- Whatever its permissions, a key **can't delete** (`refusedForKeys` in `apps/api/src/auth/plugin.ts`): every `DELETE` (except taking a client's service off hold, which removes nothing) and the bulk delete of recurring sessions get `403`. Only booked sessions can be deleted, and only with the separate Delete sessions permission. A key also can't write notes, dismiss notifications, change anyone's [own notifications](../my-notifications/README.md) or save table views.
- Only the SHA-256 of a key is stored. The key itself is shown **once**, when it's made.
- A key **expires** (90 days unless another number of days is given, at most 365) and can be **revoked** at any time. Turning the account off also stops its keys.
- There's no screen for keys yet. They're made, listed and revoked on the server's command line, so only someone with access to the server (the owner) can do it.

## The Assistant role
`--create-account` puts the account in the **Assistant** role. To change what the program can do, tick or untick that role on **Settings → Roles & access**; it applies from the next request. It starts with: see, book and edit sessions (cancel through Session Status), see and set billable, see and edit clients, plan schedules, change therapists' weekly hours, services, hours limits, where they work, booking status and the day they joined, enter staff time off for approval, and see staff, services, locations, dollar values, time off requests, Settings and the audit log. Delete is off. The role can never be given anything that changes Settings, users, prices, the rest of a staff profile, the services list or locations, or exports.

A key's own list is fixed when it's made. One made before a permission was added to the list (migrations 0082 and 0083) doesn't carry it (0084, 0085 and 0090 are the exceptions: the owner asked for the connected assistant's key to get `staff.hours`, `time_off.edit` and `staff.scheduling` too): make a new key and revoke the old one.

## Making, listing and revoking keys
Locally: `pnpm apikey …`. In production, in Coolify's **Terminal** for the container: `node dist/cli/api-key.js …`.

```
# Make the account and its key in one go (the account gets the Assistant role and a random password nobody knows)
node dist/cli/api-key.js create --email assistant@clinic.ca --name "Claude assistant" --create-account

# A key for an account that already exists, for 30 days, with fewer permissions
node dist/cli/api-key.js create --email assistant@clinic.ca --name "Claude assistant" --days 30 --permissions appointments.read,appointments.edit,schedule.plan

node dist/cli/api-key.js list
node dist/cli/api-key.js revoke --id <key id from the list>
```

Copy the printed key straight into the program's secret store. Don't paste it in chat, email or a document. If it's ever seen where it shouldn't be, revoke it and make a new one.

## Using a key
Send it on every request:

```
Authorization: Bearer vhk_…
x-vitalhis-csrf: 1        (on POST, PUT, PATCH and DELETE, as for the web app)
```

The API answers exactly as it would for that account signed in, limited to the key's permissions. A key that's unknown, revoked, expired, or whose account is off gets `401`. Other `Authorization` schemes (such as a proxy's Basic sign-in) are ignored.

## Data model (`apps/api/migrations/0080_api_keys.sql`)
`api_keys`: `user_id` (the account), `name`, `key_prefix` (the first characters, to recognise a key in the list), `key_hash` (SHA-256), `permissions` (text[]), `expires_at`, `last_used_at` (refreshed at most once a minute), `revoked_at`, timestamps.

## API
Claude connects through the [assistant connector](../assistant-connector/README.md). Besides that, every existing route accepts a key in place of the session cookie (`apps/api/src/auth/plugin.ts`, `apps/api/src/auth/api-keys.ts`).

## Access & audit
- Made and revoked only from the command line on the server.
- Audited: `api_key.created` and `api_key.revoked` (key id, account id, permission count, days; never the key), and `auth.api_key.rejected` when a well-formed key is refused (the key isn't stored, not even its start).
- What a program does with a key is audited like any other request, with the key's account as the actor.

## Notes
- The 90-day default and 365-day maximum are in code (`API_KEY_MAX_DAYS`, `newApiKeySchema`). They could become clinic settings if the owner wants to change them.
- A key gives the program access to client names and schedules, so the program's host counts as somewhere PHI goes. See the BAA note in [deployment](../deployment/README.md).
- A Settings screen for keys could come later if keys are made often.
