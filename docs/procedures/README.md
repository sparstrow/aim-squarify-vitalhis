# Scheduling procedures

## Overview
`/procedures` (menu, under Guides, command palette and a button on the Knowledge center, `procedures.read`): what the admin team does in each scheduling situation. **What happened?** is a tree of situations in groups. Each one opens as a small decision tree: a first box, a question, and a branch per answer. Every box says what to update on the **therapist profile**, the **client profile** and the **schedule**, or that nothing changes there, plus what the app does by itself and which situation comes next. Under the tree: the rules for every situation, a table of every warning with the situation that fixes it, and a suggested weekly check.

The open situation is in the URL as `?situation=<id>` (an id, never a name), so a link to it can be shared.

The [Knowledge center](../knowledge-center/README.md) explains one part of the app at a time, with screenshots. A procedure goes across parts and links to those guides.

## Data model
None: static content in `packages/shared/src/procedures.ts`, used by the page, by [Ask VitalHIS](../ai-chat/README.md) (`what_to_update`) and by the [assistant connector](../assistant-connector/README.md) (`get_procedure`).

## API
None.

## Access & audit
`procedures.read`, on Roles & access: every role but Therapist by default. It gates the page, its links and Ask VitalHIS's `what_to_update`. It's static content that shows no clinic data, so the text itself is in the web app's files. Made-up names only, no PHI.

## Keeping it up to date
The team follows these steps, so they change in the same pull request as the app:
1. Read every situation the change touches, not only the obvious one. A new option when booking can change *Book a new session*, *Decide each session* and *Regular session changes*.
2. Correct the steps, what the app does by itself (`app`), the calendar wording (`tile`) and the links (`next`, `guides`).
3. Add a situation if none covers it, and a row in `PROCEDURE_WARNINGS` for a new warning.
4. If the page looks different, retake `procedures-tree.png` and `procedures-situation.png` in the demo clinic.

What is checked for you:
- **Names.** Text in `**bold**` is something in the app, spelled as the app spells it. `apps/api/test/procedures.test.ts` fails when a button, tab, field or status is no longer in the app's code. Labels the app puts together (such as "Make version 2") are listed in the test. Use `_underscores_` to stress an ordinary word.
- **Warnings.** The same test checks their wording, and `procedures.ts` doesn't compile while a warning kind has no row.
- **Links** to situations and guides must exist.

What isn't: whether a step is still the right one, or in the right order. Nor the calendar wording in `tile`, which the app builds from the session.

## Notes
- The weekly check is a suggestion; the app doesn't track it.
- An unknown situation id says so and links back to the tree.
- It started as a page on claude.ai. That copy isn't updated; the app's page is the one to use.
