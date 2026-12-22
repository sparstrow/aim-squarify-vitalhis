import type { ServerResponse } from 'node:http';
import type { FastifyBaseLogger } from 'fastify';
import pg from 'pg';
import type { ChatLiveEvent } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db, DbClient } from '../db/pool.ts';

/**
 * Live updates for Team chat: the browser keeps one connection open (server-sent events) and Postgres
 * LISTEN/NOTIFY tells every server process what changed. Only ids travel; the browser then asks for the
 * message through the normal routes, with its own permission checks.
 */
const CHANNEL = 'vitalhis_chat';
const BEAT_MS = 25_000;
const RETRY_MS = 3_000;
/** Tabs one person can have live at once; the oldest is dropped. */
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
  let closed = false;

  const write = (c: Connection, data: unknown) => c.res.write(`data: ${JSON.stringify(data)}\n\n`);
  const drop = (c: Connection) => {
    connections.delete(c);
    c.res.end();
  };

  async function deliver(payload: string) {
    const { event, alsoUserIds } = JSON.parse(payload) as { event: ChatLiveEvent; alsoUserIds: string[] };
    const online = [...new Set([...connections].map((c) => c.userId))];
    if (!online.length) return;
    const { rows } = await db.query<{ user_id: string }>('SELECT user_id FROM chat_members WHERE chat_id = $1 AND left_at IS NULL AND user_id = ANY($2::uuid[])', [event.chatId, online]);
    const to = new Set([...rows.map((r) => r.user_id), ...alsoUserIds]);
    for (const c of connections) if (to.has(c.userId)) write(c, event);
  }

  async function listen() {
    if (listener || closed) return;
    // A connection of its own: a pooled one would be handed to other queries.
    const client = new pg.Client({ connectionString: config.database.url, ssl: config.database.ssl, keepAlive: true, application_name: 'vitalhis-chat' });
    listener = client;
    const lost = () => {
      if (listener !== client) return;
      listener = null;
      void client.end().catch(() => {});
      if (!closed && connections.size) retry = setTimeout(() => void listen(), RETRY_MS);
    };
    client.on('error', lost);
    client.on('end', lost);
    client.on('notification', (n) => void deliver(n.payload ?? '').catch(() => log.warn('chat update not delivered')));
    try {
      await client.connect();
      await client.query(`LISTEN ${CHANNEL}`);
      // Anything said while not listening was missed: have every screen catch up.
      for (const c of connections) write(c, { type: 'resync' });
    } catch {
      log.warn('chat live updates: database not reachable, trying again');
      lost();
    }
  }

  /**
   * Keeps connections open through proxies, and closes those whose sign-in ended. Looks at the sign-in
   * without refreshing it, so an open screen never holds off the automatic logoff.
   */
  async function beat() {
    if (!connections.size) return;
    const { rows } = await db.query<{ token_hash: string }>(
      `SELECT s.token_hash FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ANY($1::text[]) AND s.revoked_at IS NULL AND s.expires_at > now() AND s.last_seen_at > now() - make_interval(secs => $2)
          AND u.is_active AND u.deleted_at IS NULL
          AND (u.role = 'owner' OR EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role = u.role AND rp.permission = 'chat.use'))`,
      [[...connections].map((c) => c.tokenHash), config.session.idleSeconds],
    );
    const valid = new Set(rows.map((r) => r.token_hash));
    for (const c of [...connections]) {
      if (valid.has(c.tokenHash)) c.res.write(': still here\n\n');
      else drop(c);
    }
  }
  const timer = setInterval(() => void beat().catch(() => {}), BEAT_MS);
  timer.unref();

  return {
    beat,
    async connect(userId: string, tokenHash: string, res: ServerResponse) {
      const mine = [...connections].filter((c) => c.userId === userId);
      if (mine.length >= MAX_PER_USER) drop(mine[0]!);
      const c: Connection = { userId, tokenHash, res };
      connections.add(c);
      res.on('close', () => connections.delete(c));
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
