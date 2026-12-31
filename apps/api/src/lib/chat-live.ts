import type { ServerResponse } from 'node:http';
import type { FastifyBaseLogger } from 'fastify';
import pg from 'pg';
import { CHAT_PAUSED_EVENT, type ChatLiveEvent } from '@vitalhis/shared';
import { sessionOverSql } from '../auth/sessions.ts';
import type { Config } from '../config.ts';
import type { Db, DbClient } from '../db/pool.ts';
import { chatUserSql } from './chat.ts';

/**
 * Live updates for Team chat: the browser keeps one connection open (server-sent events) and Postgres
 * LISTEN/NOTIFY tells every server process what changed. Only ids travel; the browser then asks for the
 * message through the normal routes, with its own permission checks.
 */
const CHANNEL = 'vitalhis_chat';
const BEAT_MS = 25_000;
const RETRY_MS = 3_000;
const CONNECT_TIMEOUT_MS = 10_000;
/** Tabs one person can have live at once; the oldest is paused until someone looks at it again. */
const MAX_PER_USER = 10;

/** `alsoUserIds`: people to tell who aren't in the chat (any more). Sent when the transaction commits. */
export async function notifyChat(q: DbClient, event: ChatLiveEvent, alsoUserIds: string[] = []): Promise<void> {
  await q.query('SELECT pg_notify($1, $2)', [CHANNEL, JSON.stringify({ event, alsoUserIds })]);
}

interface Connection {
  userId: string;
  tokenHash: string;
  res: ServerResponse;
}

export function createChatLive({ config, db, log }: { config: Config; db: Db; log: FastifyBaseLogger }) {
  const connections = new Set<Connection>();
  let listener: pg.Client | null = null;
  let retry: NodeJS.Timeout | undefined;
  /** Gives up on the current database connection and starts another. */
  let lost: () => void = () => {};
  /** Connected and subscribed. */
  let listening = false;
  let closed = false;
  /** The database connection dropped, so something may have been missed. */
  let missed = false;

  const drop = (c: Connection) => {
    connections.delete(c);
    if (!c.res.destroyed) c.res.end();
  };
  const send = (c: Connection, text: string) => {
    if (c.res.destroyed || c.res.writableEnded) connections.delete(c);
    else c.res.write(text);
  };
  const write = (c: Connection, data: unknown) => send(c, `data: ${JSON.stringify(data)}\n\n`);

  /** Close connections whose sign-in ended, whose account is off, or whose role lost the chat. */
  async function dropEnded() {
    // One opened while this asks isn't in the answer: leave it alone.
    const known = [...connections];
    const { rows } = await db.query<{ token_hash: string }>(
      `SELECT s.token_hash FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ANY($1::text[]) AND s.revoked_at IS NULL AND NOT ${sessionOverSql('s')}
          AND ${chatUserSql('u')}`,
      [known.map((c) => c.tokenHash)],
    );
    const valid = new Set(rows.map((r) => r.token_hash));
    for (const c of known) if (!valid.has(c.tokenHash)) drop(c);
  }

  async function deliver(payload: string) {
    const { event, alsoUserIds } = JSON.parse(payload) as { event: ChatLiveEvent; alsoUserIds: string[] };
    const online = [...new Set([...connections].map((c) => c.userId))];
    if (!online.length) return;
    await dropEnded();
    const { rows } = await db.query<{ user_id: string }>('SELECT user_id FROM chat_members WHERE chat_id = $1 AND left_at IS NULL AND user_id = ANY($2::uuid[])', [event.chatId, online]);
    const to = event.type === 'scheduled' ? new Set([event.userId]) : new Set([...rows.map((r) => r.user_id), ...alsoUserIds]);
    for (const c of connections) if (to.has(c.userId)) write(c, event);
  }

  async function listen() {
    if (listener || closed) return;
    // A connection of its own: a pooled one would be handed to other queries.
    const client = new pg.Client({ connectionString: config.database.url, ssl: config.database.ssl, keepAlive: true, keepAliveInitialDelayMillis: BEAT_MS, connectionTimeoutMillis: CONNECT_TIMEOUT_MS, query_timeout: CONNECT_TIMEOUT_MS, application_name: 'vitalhis-chat' });
    listener = client;
    lost = () => {
      if (listener !== client) return;
      listener = null;
      listening = false;
      missed = true;
      void client.end().catch(() => {});
      if (!closed && connections.size) {
        clearTimeout(retry);
        retry = setTimeout(() => void listen(), RETRY_MS);
        retry.unref();
      }
    };
    client.on('error', lost);
    client.on('end', lost);
    client.on('notification', (n) => void deliver(n.payload ?? '').catch(() => log.warn('chat update not delivered')));
    try {
      await client.connect();
      await client.query(`LISTEN ${CHANNEL}`);
    } catch {
      log.warn('chat live updates: database not reachable, trying again');
      lost();
      return;
    }
    listening = true;
    // Anything said while not listening was missed: have every screen catch up.
    if (missed) for (const c of [...connections]) write(c, { type: 'resync' });
    missed = false;
  }

  /**
   * Keeps connections open through proxies, and closes those whose sign-in ended. Looks at the sign-in
   * without refreshing it, so an open screen never holds off the automatic logoff.
   */
  async function beat() {
    if (!connections.size) return;
    // Finds out if the database connection died without a word (a proxy dropping it).
    const client = listener;
    if (client && listening) await client.query('SELECT 1').catch(() => lost());
    await dropEnded();
    for (const c of [...connections]) send(c, ': still here\n\n');
  }
  const timer = setInterval(() => void beat().catch(() => {}), BEAT_MS);
  timer.unref();

  return {
    beat,
    async connect(userId: string, tokenHash: string, res: ServerResponse) {
      if (res.destroyed) return;
      const mine = [...connections].filter((c) => c.userId === userId);
      if (mine.length >= MAX_PER_USER) {
        // Told first, so it doesn't come straight back and push out another tab, round and round, each
        // time reading (and auditing) its chats again. A named event: tabs still on an older version ignore it.
        send(mine[0]!, `event: ${CHAT_PAUSED_EVENT}\ndata: {}\n\n`);
        drop(mine[0]!);
      }
      const c: Connection = { userId, tokenHash, res };
      connections.add(c);
      res.on('close', () => connections.delete(c));
      res.on('error', () => connections.delete(c));
      await listen();
      if (connections.has(c)) write(c, { type: 'ready' });
    },
    async close() {
      closed = true;
      clearInterval(timer);
      clearTimeout(retry);
      for (const c of [...connections]) drop(c);
      const client = listener;
      listener = null;
      await client?.end().catch(() => {});
    },
  };
}
export type ChatLive = ReturnType<typeof createChatLive>;
