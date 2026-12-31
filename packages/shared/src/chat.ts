import { z } from 'zod';
import type { Permission } from './rbac.ts';

/** Team chat: one-to-one chats and groups, with shared appointments, clients and staff. */

export const CHAT_RECORD_TYPES = ['appointment', 'client', 'staff'] as const;
export type ChatRecordType = (typeof CHAT_RECORD_TYPES)[number];
export const CHAT_RECORD_LABELS: Record<ChatRecordType, string> = { appointment: 'Appointment', client: 'Client', staff: 'Staff member' };

/** Who can open each kind of record. With only appointments.read_own, one's own sessions. */
export const CHAT_RECORD_PERMISSION: Record<ChatRecordType, readonly Permission[]> = {
  appointment: ['appointments.read', 'appointments.read_own'],
  client: ['clients.read'],
  staff: ['staff.read'],
};

// Technical limits.
export const CHAT_BODY_MAX = 4000;
export const CHAT_NAME_MAX = 80;
export const CHAT_RECORDS_MAX = 10;
export const CHAT_MEMBERS_MAX = 200;
export const CHAT_PAGE_SIZE = 50;
/** How far ahead a message can be scheduled. */
export const CHAT_SCHEDULE_MAX_DAYS = 365;
/** The reactions offered first. Any emoji can be picked. */
export const CHAT_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '✅'] as const;

export const chatPersonSchema = z.object({ id: z.uuid(), name: z.string() });
export type ChatPerson = z.infer<typeof chatPersonSchema>;

/** A shared record as this reader may see it. `none` = they can't open it, or it's gone: no name, no details. */
export const chatRecordSchema = z.object({
  type: z.enum(CHAT_RECORD_TYPES),
  id: z.uuid(),
  view: z.discriminatedUnion('access', [
    z.object({ access: z.literal('none') }),
    z.object({
      access: z.literal('full'),
      name: z.string(),
      /** Clients: care status. Staff: job title. */
      detail: z.string().nullable(),
      session: z
        .object({
          startAt: z.string(),
          endAt: z.string().nullable(),
          serviceName: z.string().nullable(),
          staffName: z.string().nullable(),
          location: z.string().nullable(),
          room: z.string().nullable(),
          status: z.object({ label: z.string(), cancelled: z.boolean() }).nullable(),
          deleted: z.boolean(),
        })
        .nullable(),
    }),
  ]),
});
export type ChatRecord = z.infer<typeof chatRecordSchema>;

export const chatEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('created') }),
  z.object({ type: z.literal('renamed') }),
  z.object({ type: z.literal('added'), people: z.array(chatPersonSchema) }),
  z.object({ type: z.literal('removed'), people: z.array(chatPersonSchema) }),
  z.object({ type: z.literal('left') }),
]);
export type ChatEvent = z.infer<typeof chatEventSchema>;

export const chatMessageSchema = z.object({
  id: z.uuid(),
  chatId: z.uuid(),
  seq: z.number().int(),
  author: chatPersonSchema,
  body: z.string(),
  event: chatEventSchema.nullable(),
  records: z.array(chatRecordSchema),
  /** Passed on from another chat. */
  forwarded: z.boolean(),
  mentions: z.array(chatPersonSchema),
  reactions: z.array(z.object({ emoji: z.string(), people: z.array(chatPersonSchema) })),
  replyTo: z
    .object({ id: z.uuid(), seq: z.number().int(), author: chatPersonSchema, body: z.string(), records: z.array(chatRecordSchema), deleted: z.boolean() })
    .nullable(),
  createdAt: z.string(),
  editedAt: z.string().nullable(),
  deleted: z.boolean(),
  /** Until when the signed-in person may change or delete it; null when they can't. */
  editableUntil: z.string().nullable(),
  deletableUntil: z.string().nullable(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const chatSummarySchema = z.object({
  id: z.uuid(),
  kind: z.enum(['direct', 'group']),
  /** The group's name, or the other person's. */
  name: z.string(),
  /** The other person in a one-to-one chat. */
  personId: z.uuid().nullable(),
  members: z.number().int(),
  muted: z.boolean(),
  unread: z.number().int(),
  /** Someone mentioned you in what you haven't read. */
  mentioned: z.boolean(),
  lastMessageAt: z.string().nullable(),
  last: z
    .object({ author: chatPersonSchema, body: z.string(), event: chatEventSchema.nullable(), recordTypes: z.array(z.enum(CHAT_RECORD_TYPES)), deleted: z.boolean() })
    .nullable(),
});
export type ChatSummary = z.infer<typeof chatSummarySchema>;
export const chatListSchema = z.object({ chats: z.array(chatSummarySchema) });
export type ChatList = z.infer<typeof chatListSchema>;

export const chatDetailSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['direct', 'group']),
  name: z.string(),
  /** False for an owner reading a chat they aren't in: they can only read. */
  isMember: z.boolean(),
  isAdmin: z.boolean(),
  muted: z.boolean(),
  /** Where the person had read up to, for the "New messages" line. */
  lastReadSeq: z.number().int(),
  members: z.array(chatPersonSchema.extend({ isAdmin: z.boolean(), lastReadSeq: z.number().int(), /** They can't see messages up to here: said before they joined. */ visibleFromSeq: z.number().int(), active: z.boolean() })),
});
export type ChatDetail = z.infer<typeof chatDetailSchema>;

export const chatUnreadSchema = z.object({ chats: z.number().int() });
export type ChatUnread = z.infer<typeof chatUnreadSchema>;
export const chatPeopleSchema = z.object({ people: z.array(chatPersonSchema) });
export type ChatPeople = z.infer<typeof chatPeopleSchema>;

export const chatDirectSchema = z.object({ userId: z.uuid() });
const chatName = z.string().trim().min(1).max(CHAT_NAME_MAX);
const userIds = z.array(z.uuid()).min(1).max(CHAT_MEMBERS_MAX);
export const chatGroupCreateSchema = z.object({ name: chatName, userIds });
export type ChatGroupCreate = z.input<typeof chatGroupCreateSchema>;
export const chatRenameSchema = z.object({ name: chatName });
export const chatMembersAddSchema = z.object({ userIds });
export const chatMemberUpdateSchema = z.object({ isAdmin: z.boolean() });
export const chatMuteSchema = z.object({ muted: z.boolean() });

export const chatRecordRefSchema = z.object({ type: z.enum(CHAT_RECORD_TYPES), id: z.uuid() });
export type ChatRecordRef = z.infer<typeof chatRecordRefSchema>;

const chatWrittenSchema = z.object({
  body: z.string().trim().max(CHAT_BODY_MAX).default(''),
  records: z.array(chatRecordRefSchema).max(CHAT_RECORDS_MAX).default([]),
  mentions: z.array(z.uuid()).max(CHAT_MEMBERS_MAX).default([]),
  replyToId: z.uuid().nullable().default(null),
  clientKey: z.uuid(),
});
export const chatSendSchema = chatWrittenSchema
  .extend({
    /** Pass on this message, from any chat the person is in, instead of writing one. */
    forwardOfId: z.uuid().nullable().default(null),
  })
  .refine((m) => (m.forwardOfId ? m.body === '' && !m.records.length && !m.mentions.length && !m.replyToId : m.body !== '' || m.records.length > 0), { path: ['body'] });
export type ChatSend = z.input<typeof chatSendSchema>;

/** A message written now and sent at `sendAt`. */
export const chatScheduleSchema = chatWrittenSchema.extend({ sendAt: z.iso.datetime() }).refine((m) => m.body !== '' || m.records.length > 0, { path: ['body'] });
export type ChatSchedule = z.input<typeof chatScheduleSchema>;
/** One that waits. Only its author ever gets it. */
export const chatScheduledSchema = chatMessageSchema.pick({ id: true, chatId: true, body: true, records: true, mentions: true, replyTo: true }).extend({ sendAt: z.string() });
export type ChatScheduled = z.infer<typeof chatScheduledSchema>;
export const chatScheduledListSchema = z.object({ scheduled: z.array(chatScheduledSchema) });
export type ChatScheduledList = z.infer<typeof chatScheduledListSchema>;
export const chatEditSchema = z.object({ body: z.string().trim().min(1).max(CHAT_BODY_MAX), mentions: z.array(z.uuid()).max(CHAT_MEMBERS_MAX).default([]) });
export type ChatEdit = z.input<typeof chatEditSchema>;
/** The server checks it's one emoji. */
export const chatReactionSchema = z.object({ emoji: z.string().min(1).max(32).nullable() });

/** One page of messages: the newest, those before or after a point, those around one, or some by id. */
export const chatMessagesQuerySchema = z
  .object({ before: z.number().int().positive(), after: z.number().int().nonnegative(), around: z.number().int().positive(), ids: z.array(z.uuid()).min(1).max(CHAT_PAGE_SIZE) })
  .partial()
  .refine((q) => Object.values(q).filter((v) => v !== undefined).length <= 1);
export type ChatMessagesQuery = z.input<typeof chatMessagesQuerySchema>;
export const chatMessagesSchema = z.object({ messages: z.array(chatMessageSchema), hasOlder: z.boolean(), hasNewer: z.boolean() });
export type ChatMessages = z.infer<typeof chatMessagesSchema>;

export const chatReadSchema = z.object({ seq: z.number().int().nonnegative() });

/** Search words are in a POST body, so they never sit in a URL. */
export const chatSearchSchema = z.object({ search: z.string().trim().min(2).max(100), chatId: z.uuid().optional() });
export const chatSearchResultsSchema = z.object({
  results: z.array(z.object({ messageId: z.uuid(), seq: z.number().int(), chatId: z.uuid(), chatName: z.string(), author: chatPersonSchema, body: z.string(), createdAt: z.string() })),
});
export type ChatSearchResults = z.infer<typeof chatSearchResultsSchema>;

/** Find something to share. Appointments: one clinic day's, today when left out. */
export const chatRecordSearchSchema = z.object({ type: z.enum(CHAT_RECORD_TYPES), search: z.string().trim().max(100).default(''), date: z.iso.date().optional() });
export const chatRecordResultsSchema = z.object({ records: z.array(chatRecordSchema) });
export type ChatRecordResults = z.infer<typeof chatRecordResultsSchema>;

/** Before sending: who in the chat won't be able to open what's being shared. */
export const chatShareCheckSchema = z.object({ records: z.array(chatRecordRefSchema).min(1).max(CHAT_RECORDS_MAX), chatId: z.uuid().optional(), userId: z.uuid().optional() }).refine((q) => !q.chatId !== !q.userId);
export const chatShareCheckResultSchema = z.object({ cantOpen: z.array(chatPersonSchema) });
export type ChatShareCheckResult = z.infer<typeof chatShareCheckResultSchema>;

/** Where a record was shared, in the chats the person is in. */
export const chatAboutSchema = z.object({
  shares: z.array(
    z.object({ messageId: z.uuid(), seq: z.number().int(), chatId: z.uuid(), chatName: z.string(), author: chatPersonSchema, body: z.string(), createdAt: z.string(), replies: z.number().int() }),
  ),
});
export type ChatAbout = z.infer<typeof chatAboutSchema>;

/** Every chat in the clinic, for an owner. */
export const chatAllSchema = z.object({
  chats: z.array(z.object({ id: z.uuid(), kind: z.enum(['direct', 'group']), name: z.string(), members: z.number().int(), messages: z.number().int(), lastMessageAt: z.string().nullable() })),
});
export type ChatAll = z.infer<typeof chatAllSchema>;

/** What the live connection says: ids only. The screen then asks for what changed, with its own permissions. */
export type ChatLiveEvent =
  | { type: 'message'; chatId: string; messageId: string; authorId: string; isNew: boolean }
  | { type: 'read'; chatId: string; userId: string; seq: number }
  | { type: 'typing'; chatId: string; userId: string }
  /** What this person has scheduled in the chat changed. Told to nobody else. */
  | { type: 'scheduled'; chatId: string; userId: string }
  | { type: 'chat'; chatId: string };
/** The name of the event sent to a tab whose live connection closes because the person has too many open. */
export const CHAT_PAUSED_EVENT = 'paused';

/** Phone alerts. `publicKey` is null when the server isn't set up to send them. */
export const pushStatusSchema = z.object({ publicKey: z.string().nullable() });
export type PushStatus = z.infer<typeof pushStatusSchema>;
export const pushEndpointSchema = z.object({ endpoint: z.url({ protocol: /^https$/ }).max(1000) });
export const pushSubscribeSchema = pushEndpointSchema.extend({ keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }) });
