# Ask VitalHIS (AI chat)

## Overview
A chat panel (sidebar; top bar on a phone) that answers staff questions from the app, so people don't have to ask whoever holds the schedule in their head. It is also pinned at the top of Team chat as **VitalHIS AI** (only when Ask VitalHIS is on, set up, and the role may use it), sharing its conversation with the sidebar panel. From any Team chat message menu, staff can choose **Ask VitalHIS AI** to ask about that message; the message shows above the question with the note *"This message goes to the AI service with your question."* The **Share** button (paperclip) beside the question box, in Team chat and in the sidebar panel, adds up to 10 appointments, clients or staff to a question with Team chat's own picker; they show as cards, with questions to start from, and can be sent without typing anything. It only reads, and only what the person could already see. **Off by default**: an owner or admin turns it on in Settings once an AI provider is set up on the server.

It can look up:
| Lookup | Answers | Needs |
|---|---|---|
| `find_sessions` | Sessions in a date range by client, therapist, service or location; counts and hours, with cancelled ones counted apart; dollar values only with billing access | seeing sessions (all, or own only) |
| `who_is_away` | Therapists' and clients' time off | seeing the calendar |
| `staff_profile` | One person's profile: working hours by day and location (now and later), new hours waiting, time-off dates, services, where they work, job title, experience, last day, booking status. Never why they're off, or the note | `staff.read` |
| `who_is_free` | Who can take a slot (the Slot Finder's checks) | `schedule.plan` |
| `sick_day_cover` | A therapist's sessions on a day and who could take them | `schedule.plan` |
| `how_to` | Steps from a Knowledge center guide | – |
| `what_to_update` | A [scheduling procedure](../procedures/README.md): what to update in a situation | – |

Under each answer: links to the pages it used and when Clockify last synced, or "No clinic records were looked up for this answer". Answers are shown as plain text, so nothing in one can become a link, image or markup.

It says so when asked for something the app doesn't hold: when a family told the clinic, whether they were called, a waiting list, or what a family owes (the app has the value of sessions, not invoices or payments).

States: example questions when empty, "Looking it up…", an error with Try again, and the daily limit reached. The button is hidden when the chat is off, not set up, or the person lacks the permission.

## How access is kept
Each lookup calls one of the app's own read-only routes (the `ReadRoute` list in `apps/api/src/lib/ai-lookups.ts`) **with the person's own session**. So the permission check, own-sessions scope, dollar-value rule and audit event are the page's own, not a copy. The AI never gets data the person can't see, so no wording of a question can get it out. It has no database access and no route that changes anything.

**Shared records** are read on the server for each question with Team chat's `resolveRecords`, as the person asking: the same permissions, own-sessions scope and billing rule as a card. One they can't open, or that was removed, reaches the AI only as "not available". Records shared earlier in the conversation are read again each time, so an answer uses them as they are now. What the AI gets is what the card shows: a session's client, time, service, therapist, place and status; a client's name and status; a staff member's name and job title. It has no lookup for the rest of a client's profile.

## Data model
- `clinic_settings.ai_chat` (migration 0058), default `false`.
- Permission `ai_chat.use`, given to every role by 0058; change it on Roles & access.
- **Conversations aren't stored.** They live in the browser's memory, are sent with each question (the last 13 messages) and go when the page is reloaded or the person signs out.

## API
| Route | Permission | Does |
|---|---|---|
| `GET /api/ai-chat` | `ai_chat.use` | `{ enabled, configured, provider, remaining }` |
| `POST /api/ai-chat` | `ai_chat.use` | `{ messages: [{ role, text, about?, records? }] }` → `{ answer, sources, syncedAt, remaining }`. User messages from Team chat may carry `about` (the message asked about, max 6000), put into the prompt between marker lines as data. `records` (max 10, `{ type, id }`) are what was shared: ids only. |
| `POST /api/chats/records/search` | `chat.use` or `ai_chat.use`, and the record's own permission | Team chat's picker, also used here |

Provider problems come back as `502` with `ai_key`, `ai_model`, `ai_busy` or `ai_failed`, never with the provider's own message (it can quote the request).

## Setting up a provider
Server env vars; any provider works, one at a time:
- `AI_PROVIDER`: `anthropic`, `openai`, `google`, `xai`, `mistral`, `deepseek`, `groq`, `together`, `cohere`, `openrouter` (one key, hundreds of models) or `custom` (anything with an OpenAI-style API, with `AI_BASE_URL`).
- `AI_MODEL`: that provider's model id. It must support tool calling.
- `AI_API_KEY`: secret. `AI_DAILY_LIMIT`: questions per person per day (default 50).

Only Gemini has been tried against a live service (results below). Ask the questions in Notes again after changing model: small models differ in how well they use the lookups.

### Gemini models, tried 2026-12-22
Ten questions each through this route, on the demo clinic, with a **free-plan** key (so busy times and limits are the free plan's):

| Model | Answered | Average | Notes |
|---|---|---|---|
| `gemini-3.5-flash-lite` | 10/10 | 6.5 s | All right in substance. About US$0.004 a question on the paid plan. **Use this one.** |
| `gemini-3.1-flash-lite` | 10/10 | 1.8 s | Told a therapist a colleague had no sessions, instead of that they can't see them. Retires 2027-05-07. |
| `gemini-4-hydrogen` | 8/10 | 12 s | Good answers, then the free plan's limit. |
| `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-helium` | stopped early | 25 to 49 s | Right when they answered, but often busy or past the 55 s limit. |
| `gemini-4-neon`, `gemini-4-carbon` | none | | Paid plan only. |
| `gemini-2.5-flash`, `gemini-2.5-flash-lite`, `gemini-4-argon` | none | | Closed to this key. |

A question takes about two requests. The free plan allows 15 a minute for `gemini-3.5-flash-lite`, counted per Google project and not per key, and Google may use and have people read what's sent on it: never use it for real clients. Don't spread the load over several projects or keys: Google's API terms don't allow getting around its limits. Turn on billing instead.

## Access & audit
- **Questions, client names and sessions leave the clinic's systems for the provider.** Don't turn it on for real clients without a signed health-privacy agreement with them, on a plan that doesn't train on or keep the data. When someone asks about a Team chat message, the chosen message's text, its cards' details as that person sees them, and the message it replies to go to the provider; nothing else from Team chat does. For shared records, what the card shows goes too.
- `ai_chat.asked` is written before anything is sent (with `fromTeamChat: true` when `about` is present, and `records`: the types and ids shared); `ai_chat.answered` after, with the provider, lookup names, steps, tokens, and a code on failure. Never the question, answer, message text, or names. Each lookup also writes the page's usual event.

## Notes
- Dates and times are written out for the AI ("Tue, Dec 22, 2026", "4:30 PM") because models got weekdays wrong working them out.
- Staff are found by Clockify name or full name.
- For days to come, `find_sessions` sees booked sessions only and says drafts and recurring sessions may be missing. Sick-day cover includes drafts, marked as not booked.
- Tests: `apps/api/test/ai-chat.test.ts`, with a stand-in AI; they check what reaches it for each role.
- Demo clinic: uses a stand-in AI (`apps/api/src/demo/ai.ts`) when no provider is set.
- Try in the demo clinic: "Who is off next week?", "Who can do in-home ABA this Friday 4:30 to 6:30?", "How many hours is each therapist booked this week?", "How much did we bill last week?" as a Scheduler and as an Admin, "Cancel all sessions tomorrow".
