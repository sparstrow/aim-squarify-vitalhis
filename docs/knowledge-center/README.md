# Knowledge center

## Overview
`/knowledge` (sidebar and command palette, `knowledge.read`): step-by-step guides for each part of the app. Each guide has a summary, who it's for, **Steps**, **What you'll see** (situation → what the app shows) and screenshots that open larger on click. Guides are grouped by area and searchable (title, summary, steps and situations). The open guide is in the URL as `?guide=<id>` (an id, never a name).

What to do in a scheduling situation, across several parts of the app, is on [Scheduling procedures](../procedures/README.md), which links to the guides.

**Every feature adds or updates a guide** when it's built, with screenshots from the demo clinic.

## The demo clinic (screenshots)
Screenshots never come from real data: the repo is public and the images ship in the web bundle. They're taken in a demo copy of the app:
- `pnpm --filter @vitalhis/api demo:seed` rebuilds the `<dev database>_demo` database (local only) with a made-up clinic: 13 staff (one has left, one is a shared account for a group program), 16 clients, two weeks of sessions, a draft for next week, time off, an avoid-list entry, dyad settings, client flags, linked siblings, a locked schedule and waiting new hours. Dates follow the week it runs in. The sign-in is the dev owner from `apps/api/.env`, with the same password as the dev app (its hash is copied from the dev database). It is linked to one demo therapist, for My hours. A made-up owner, `demo@example.test` (password in `src/demo/seed.ts`), is there for scripts that take screenshots.
- Launch configs `demo-api` (port 3002, `src/demo/server.ts`: the API with a Clockify stand-in that reads and writes the demo database only) and `demo-web` (`vite --mode demo`, http://demo.localhost:5174, its own host so its cookie never mixes with the dev app's).
- The demo clinic also has made-up chat accounts and a stand-in AI when no provider is set (see `src/demo/chat.ts` and `src/demo/ai.ts`).
- Images go in `apps/web/public/knowledge/`, guides in `packages/shared/src/guides.ts`. Each step can carry its own screenshot (`shot`), shown beside the step.
- Prerequisites: a guide can set `prereqs: [{ guide?, text }]`, shown as **Before you start** between the summary and the steps. `text` says in one plain sentence what must be done first and why; `guide` is another guide's `id` and adds an "Open" link (an unknown id just drops the link). Leave `guide` out when no guide covers it. Add prereqs only when the feature truly depends on something done elsewhere first.
- Keep screenshots sharp: take them at an 800px-wide viewport with the sidebar collapsed (the browser tool captures at most 800px across, so that's 1:1), crop each to the card or form the step is about, and save as PNG. The page never stretches an image beyond its own size.
- Rebuilding the demo signs everyone out of it; to undo a change made while taking screenshots, reverse it in the app instead.

## Data model
None: static content in `packages/shared`, used by the page and by [Ask VitalHIS](../ai-chat/README.md).

## API
None.

## Access & audit
`knowledge.read`, on Roles & access: every role by default. Someone sees only the guides for what they can use: each guide says which permission that is (`needs`, or `everyone`), and `canUseGuide` checks it on the page, on links from the procedures and in Ask VitalHIS's `how_to`. So a therapist gets a handful, and changing a role on Roles & access changes its guides. A new guide doesn't compile without `needs`; `apps/api/test/guides.test.ts` lists what a therapist sees. It shows no clinic data, and the guides and pictures are static files of the web app. Guides name made-up people only and contain no PHI.

## Notes
- A missing image shows "Screenshot not found" instead of breaking the page; a search with no match says so.
