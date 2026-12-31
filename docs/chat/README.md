# Team chat

## Overview
One-to-one chats and groups between staff who sign in to VitalHIS, with replies, `@mentions`, reactions, forwarding, scheduled messages, and shared records (appointments, clients, staff).

- **Where:** menu item **Chat** at `/chat` (`?chat=<id>&at=<message number>`; ids only).
  - **Left:** list of chats with search, a **New chat** button (choose a person, or **New group** with name and people), a bell for phone alerts, and for owners the tabs **My chats** and **All chats** (read only). **VitalHIS AI** is pinned at the top of the list when Ask VitalHIS is on, set up, and the role may use it; it shares its conversation with the menu's Ask VitalHIS and isn't stored. It has the same **Share** button as a chat (see [Ask VitalHIS](../ai-chat/README.md)).
  - **Right:** the conversation. On a phone, the conversation fills the screen with a back arrow.
- **Conversation header:** name, people, search in this chat, and info (people, add people, rename, make admin, remove, mute, leave). Chat info tells staff: *"Messages are kept by the clinic as part of its records."*
- **Writing a message:** **Share** (a paperclip on a phone: Appointment by date, Client, Staff), an emoji button in the message box on a computer, text with `@mentions`, and Send (`Enter`; `Shift+Enter` for a new line). Before sending a shared record, the message box names anyone in the chat who can't open it.
- **Sending later:** a clock beside Send on a computer; on a phone or tablet, press and hold Send and tap **Schedule message**. The dialog offers tomorrow at 9:00 AM. *You scheduled a message. Click to view* at the end of the conversation opens **Scheduled messages**, with **Copy text** and **Delete** for each. Only the author sees them until they're sent.
- **Messages:** each message has a menu with 7 quick reactions (`👍`, `❤️`, `😂`, `😮`, `😢`, `🙏`, `✅`) plus `+` for the full emoji picker with search, **Reply**, **Forward** (pick several chats or people), **Ask VitalHIS AI** (when Ask VitalHIS is available; shows the message above the question with *"This message goes to the AI service with your question."* and isn't stored), **Copy text**, **Edit** (own non-forwarded messages, 15 min), **Delete for everyone** (own messages, 60 min), and **Seen by**. On a phone, press and hold a message for the menu, and swipe a message right to reply (anywhere on its row, theirs or your own).
- **Shared records:** a card that shows the record as it is now. An appointment opens beside the chat; a client or staff member opens their profile. If the reader can't open it, the card says *"You don't have access to this"* with no name. When a session gets a new therapist and is re-created in Clockify (`recreate` in `apps/api/src/routes/standing-scope.ts`), its appointment cards move to the new session.
- **Conversations on records:** on the appointment, client, and staff panes, on the client profile's **Overview** tab and on the staff profile's own **Conversations** tab (its number is how many there are), a **Conversations** section has a **Share in chat** button and the list of chats (that you're in) where the record was shared; clicking one opens it at that message.

## Data model (`apps/api/migrations/0091_chat.sql`, migrations 0092 and 0114)
- `chats`: `id` (uuid PK), `kind` (`'direct' | 'group'`), `name` (non-empty, ≤80 for groups), `direct_key` (unique, lowest user id first, ensuring one direct chat per pair), `created_by`, `last_message_at`, `created_at`, `updated_at`, `deleted_at`.
- `chat_messages`: `id` (uuid PK), `seq` (identity bigint, message order), `chat_id`, `author_user_id`, `body` (≤4000), `event` (`jsonb` for system events: created, renamed, added, removed, left), `reply_to_id`, `forwarded` (boolean, migration 0092), `client_key` (unique per author for idempotent sends), `edited_at`, `created_at`, `updated_at`, `deleted_at`.
- `chat_message_edits`: `id`, `message_id`, `body` (previous text before each edit), `created_at`.
- `chat_members`: `(chat_id, user_id)` PK, `is_admin`, `muted`, `visible_from_seq` (new members only see messages after joining), `last_read_seq`, `joined_at`, `left_at` (ends access), `updated_at`.
- `chat_message_records`: `(message_id, position)` PK, `entity_type` (`'appointment' | 'client' | 'staff'`), `entity_id` (uuid; for appointments, `clockify_time_entries.id`).
- `chat_mentions`: `(message_id, user_id)` PK.
- `chat_reactions`: `(message_id, user_id)` PK, `emoji`, `created_at`. One reaction per person per message; accepts any single emoji (checked with `\p{RGI_Emoji}`).
- `chat_scheduled_messages` (0114): `id`, `chat_id`, `author_user_id`, `body`, `mention_user_ids`, `reply_to_id`, `client_key` (unique per author), `send_at`, `sent_at` + `message_id` (once sent), `not_sent_at` (its author could no longer write there when it was due), `created_at`, `updated_at`, `deleted_at`.
- `chat_scheduled_records` (0114): the records it will share, shaped like `chat_message_records`.
- `push_subscriptions`: `id` (uuid PK), `user_id`, `endpoint` (unique, ≤1000), `p256dh`, `auth`, `created_at`, `updated_at`.
- Shared (`packages/shared/src/chat.ts`): `CHAT_RECORD_TYPES`, `CHAT_RECORD_PERMISSION`, `CHAT_BODY_MAX` (4000), `CHAT_NAME_MAX` (80), `CHAT_RECORDS_MAX` (10), `CHAT_MEMBERS_MAX` (200), `CHAT_PAGE_SIZE` (50), `CHAT_REACTIONS`, and Zod schemas for chats, messages, search, record sharing, live events, and push alerts.

## API (`apps/api/src/routes/chat.ts`)
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/chats/events` | `chat.use` | SSE live updates stream; tied to the user's session. |
| GET | `/api/chats` | `chat.use` | List chats the user is in, with unread and mention counts. |
| GET | `/api/chats/unread` | `chat.use` | `{ chats }`: unread chat count (muted chats count only on mention). Not audited. |
| GET | `/api/chats/people` | `chat.use` | Active staff accounts eligible for chat (names only). |
| GET | `/api/chats/all` | `chat.read_all` | All clinic chats (read only, for owners). |
| POST | `/api/chats/direct` | `chat.use` | Body `{ userId }`. Opens or creates the 1-to-1 chat. |
| POST | `/api/chats` | `chat.use`, `chat.create_groups` | Body `{ name, userIds }`. 201 `{ ...chatDetail }`. |
| GET | `/api/chats/:id` | `chat.use` (+ member or `chat.read_all`) | Chat detail and member list (`isMember: false` for owner read-only view). |
| PATCH | `/api/chats/:id` | `chat.use` (+ group admin) | Rename group. |
| POST | `/api/chats/:id/members` | `chat.use` (+ group admin) | Add members (sets `visible_from_seq` so prior history stays hidden). |
| DELETE | `/api/chats/:id/members/:userId` | `chat.use` (+ group admin or self) | Remove member or leave group; promotes oldest member if last admin leaves; soft-deletes empty group. |
| PATCH | `/api/chats/:id/members/:userId` | `chat.use` (+ group admin) | Toggle `isAdmin` (refuses removing the last admin). |
| PUT | `/api/chats/:id/mute` | `chat.use` (+ member) | Body `{ muted }`. |
| POST | `/api/chats/:id/messages/query` | `chat.use` (+ member or `chat.read_all`) | Body `chatMessagesQuerySchema` (`before`, `after`, `around`, or `ids`). |
| POST | `/api/chats/:id/messages` | `chat.use` (+ member) | Body `chatSendSchema` (`body`, `records`, `mentions`, `replyToId`, `forwardOfId`, `clientKey`). With `{ forwardOfId, clientKey }`, passes on a message from any chat the sender is in (text plus only the cards the sender can open; others are left out; nothing left returns `403 cant_share`), marks it `forwarded`, can't be edited, can be deleted. 201 message. |
| GET | `/api/chats/:id/scheduled` | `chat.use` (+ member) | `{ scheduled }`: the person's own messages waiting in this chat, next one first. Never anyone else's, for an owner too. |
| POST | `/api/chats/:id/scheduled` | `chat.use` (+ member) | Body `chatScheduleSchema`: as a message, without `forwardOfId`, plus `sendAt`. `400 in_the_past`, `400 too_far` (over 365 days). The same checks as sending. Asked again with the same `clientKey` while it waits: the same one, at the new time. 201 scheduled message. |
| DELETE | `/api/chats/scheduled/:id` | `chat.use` (+ author) | Soft-deletes one that waits; `404` once it was sent or deleted. |
| PATCH | `/api/chats/messages/:id` | `chat.use` (+ author, ≤15 min) | Edit message body and mentions (not allowed for forwarded messages); saves old body in `chat_message_edits`. |
| DELETE | `/api/chats/messages/:id` | `chat.use` (+ author, ≤60 min) | Soft-deletes message for everyone. |
| PUT | `/api/chats/messages/:id/reaction` | `chat.use` (+ member) | Body `{ emoji }` (`null` clears reaction). Accepts any single emoji (checked with `\p{RGI_Emoji}`), else `400 not_an_emoji`. |
| POST | `/api/chats/:id/read` | `chat.use` (+ member) | Body `{ seq }`. Advances `last_read_seq`. |
| POST | `/api/chats/:id/typing` | `chat.use` (+ member) | Broadcasts typing event. |
| POST | `/api/chats/search` | `chat.use` | Body `{ search, chatId? }` (POST keeps search words out of URLs). |
| POST | `/api/chats/records/search` | `chat.use` or `ai_chat.use`, + `CHAT_RECORD_PERMISSION[type]` | Search appointments (by date), clients, or staff to share, in a chat or with VitalHIS AI. |
| POST | `/api/chats/share-check` | `chat.use` | Returns `cantOpen`: chat members who lack permission to open the selected records. |
| GET | `/api/chats/about/:type/:id` | `chat.use` + `CHAT_RECORD_PERMISSION[type]` | Chats the user is in where the record was shared. |
| GET | `/api/chats/alerts` | any of `PHONE_ALERT_PERMISSIONS` | Returns `{ publicKey }` (`null` when VAPID keys are not configured). |
| POST | `/api/chats/alerts/check` | same | Checks whether a browser push endpoint belongs to the current user. |
| POST | `/api/chats/alerts/subscribe` | same | Saves a browser push subscription (restricted to known push service hosts). |
| POST | `/api/chats/alerts/unsubscribe` | same | Removes a browser push subscription. |

## Access & audit
- **Permissions:** `chat.use` and `chat.create_groups` are granted by default to all staff roles except `assistant`. `chat.read_all` is **owner only** and is listed in `NEVER_GRANTED` for all other roles.
- **Owner access:** an owner (`chat.read_all`, never grantable to other roles) can read any chat in the clinic, read only, audited with `asOwner: true` in `chat.viewed` and `chat.messages_viewed`. Chat info tells staff that messages are kept by the clinic as part of its records.
- **Shared records never widen access:** each record is resolved per reader against `CHAT_RECORD_PERMISSION` (`appointment` → `appointments.read` or `appointments.read_own` for their own sessions, `client` → `clients.read`, `staff` → `staff.read`). Anything the reader can't open returns `{ access: 'none' }` with no name.
- **History retention:** deleted message text (`deleted_at`) and earlier versions (`chat_message_edits`) stay in the database, but no route returns them.
- **Non-members** receive `404` (never `403`) on chat routes so chat IDs cannot be probed. Error messages never echo input values; request bodies, message text, and search terms are never logged.
- **Phone alerts** (`apps/api/src/lib/push.ts`): web push payloads carry only `{ chatId }` and no PHI, names, or message text; the service worker shows a fixed generic alert (*"New message in VitalHIS"*). Muted chats only alert when the user is `@mentioned`, and nobody is alerted who turned off New messages in [My notification settings](../my-notifications/README.md). The same devices get alerts about a person's own sessions, time off and hours. Alerts belong to one person on one device: pressing Sign out stops them there, the automatic sign-out doesn't, and signing in as someone else drops them.
- **Asked once per person and device** (`apps/web/src/components/chat/alerts-prompt.tsx`): the first time someone is signed in on a device where alerts can be turned on, *Get alerts on this device?* offers **Turn on** and **Not now**. Browsers only allow alerts after a tap, so they can't start on. Any answer is remembered in that browser (`localStorage` `vitalhis.alertsAsked`, account ids only); after that the bell in Team chat, or My notification settings, is the way to change it. Not shown when the server has no keys, alerts are blocked, or an iPhone has VitalHIS open in Safari.
- **Audit events** (IDs and counts only, never message text, names, or search words): `chats.listed`, `chats.all_listed`, `chat.viewed`, `chat.messages_viewed`, `chat.created`, `chat.updated`, `chat.members_changed`, `chat.message_sent` (with `scheduledId` when it was scheduled), `chat.message_scheduled`, `chat.scheduled_viewed` (not when nothing waits), `chat.scheduled_deleted`, `chat.scheduled_not_sent`, `chat.message_edited`, `chat.message_deleted`, `chat.message_reacted`, `chat.searched`, `chat.records_searched`, `chat.share_checked`, `chat.record_shares_viewed`, `chat.records_moved`, `chat.alerts_changed`.

## Notes
- **Live updates:** SSE (`GET /api/chats/events`) backed by Postgres `LISTEN/NOTIFY` (`apps/api/src/lib/chat-live.ts`, channel `vitalhis_chat`). Only IDs travel over the stream; the client fetches changes through the normal permission-checked routes. `useChatLive` (`apps/web/src/lib/chat.ts`) holds the one connection per tab, and everything is fetched again after it drops. Requires a direct or session-pooled Postgres connection (not a transaction pooler). The SSE heartbeat checks the session without refreshing `last_seen_at`, so an open tab never holds off auto-logoff.
- **Scheduled messages** (`apps/api/src/lib/chat-scheduled.ts`): every server process looks for due messages every 10 s (`startScheduledMessages`) and sends each in its own transaction with `FOR UPDATE SKIP LOCKED`, so one goes once however many servers run, and one that fails is tried again next round. After the server was down, late ones are sent when it's back. When sent it's an ordinary message, with its time, unread count and phone alert from that moment. What it shares is checked when it's scheduled; the card shows the record as it is when read, and a session made again in Clockify keeps its card. If the author left the chat, was turned off or lost `chat.use`, it isn't sent. The live event `scheduled` goes to the author's own screens only.
- **Many tabs:** one person can have 10 live tabs (`MAX_PER_USER`). When an 11th opens, the oldest gets a `paused` event and its connection closes. It connects again and catches up when someone goes back to it (or after 10 s if it's still on screen). Without the event, tabs reconnected by themselves and pushed each other out endlessly, each time reading the chat list again and writing `chats.listed`.
- **Values that could become settings:** the time offered first when scheduling (tomorrow 9:00 AM), edit window 15 min (`CHAT_EDIT_MINUTES`), delete window 60 min (`CHAT_DELETE_MINUTES`), and keeping messages with no expiry.
- **Technical constants:** alert delay 8 s (`ALERT_DELAY_MS`, so someone actively reading isn't alerted), `CHAT_BODY_MAX` (4000), `CHAT_NAME_MAX` (80), `CHAT_RECORDS_MAX` (10), `CHAT_MEMBERS_MAX` (200), `CHAT_PAGE_SIZE` (50).
- **Emoji picker data:** comes from `emojibase-data` 18.0.0 (MIT), generated into `apps/web/src/components/chat/emoji-data.json` (up to emoji version 15, no skin tone variants).
- **Tests:** `apps/api/test/chat.test.ts`, `apps/api/test/chat-scheduled.test.ts`.
- **Later, not built:** photos/files, voice notes, polls, tasks, pinned messages.
