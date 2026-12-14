# Browser tab titles

## Overview
Each browser tab is named after what is on screen: `Clients · VitalHIS`, `Calendar · VitalHIS`, or on a profile the person's name (`Jane Doe · VitalHIS`). Leaving the screen puts it back to `VitalHIS`.

- Pages with a `PageHeader` use its title (`tabTitle` overrides it: Home's greeting shows as `Home`).
- Client and staff profiles use the person's name, and `Client profile` / `Staff profile` until it loads.
- Sign in, account setup and "Page not found" are named too.

The hook is `useTabTitle` in `apps/web/src/lib/tab-title.ts`.

## Data model
None.

## API
None.

## Access & audit
No new reads. A client's name is in the title only after the profile loaded, which the server already checks and audits.

## Notes
A profile title puts the person's name in the tab strip (visible when sharing a screen) and in that device's browser history, which the browser may sync to other devices. The client id still never goes in the URL.
