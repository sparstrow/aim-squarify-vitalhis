import type { Db } from '../db/pool.ts';
import { createUser } from '../users/create.ts';

/** Made-up accounts to chat with (sign in with the same password as demo@example.test) and a group that talks about a session. */
export async function seedChat(db: Db): Promise<void> {
  const one = async (sql: string, params: unknown[] = []) => (await db.query<{ id: string }>(sql, params)).rows[0]!.id;
  const account = (email: string, name: string, role: 'scheduler' | 'staff') => createUser(db, { email, name, role, password: 'demo-clinic-local' }, { userId: null, via: 'cli' });
  const manager = await one(`SELECT id FROM users WHERE email = 'demo@example.test'`);
  const scheduler = await account('morgan@example.test', 'Morgan Ellis', 'scheduler');
  const nina = await account('nina@example.test', 'Nina Costa', 'staff');
  const sam = await account('sam@example.test', 'Sam Okafor', 'staff');
  for (const [name, id] of [['Nina Costa', nina], ['Sam Okafor', sam]] as const) await db.query('UPDATE staff SET user_id = $2 WHERE name = $1', [name, id]);

  // Their next one, or at the end of the week their last.
  const session = await one(
    `SELECT id FROM clockify_time_entries WHERE user_name = 'Nina Costa' AND deleted_in_source_at IS NULL ORDER BY start_at <= now(), abs(extract(epoch FROM start_at - now())) LIMIT 1`,
  );
  const client = await one(`SELECT c.id FROM clients c JOIN clockify_time_entries e ON e.clockify_project_id = c.clockify_project_id WHERE e.id = $1`, [session]);

  const group = await one(`INSERT INTO chats (kind, name, created_by) VALUES ('group', 'Scheduling team', $1) RETURNING id`, [scheduler]);
  await db.query(`INSERT INTO chat_members (chat_id, user_id, is_admin) SELECT $1, u, u = $2 FROM unnest($3::uuid[]) AS u`, [group, scheduler, [scheduler, manager, nina, sam]]);
  const direct = await one(`INSERT INTO chats (kind, direct_key, created_by) VALUES ('direct', $1, $2) RETURNING id`, [[manager, nina].sort().join(':'), nina]);
  await db.query('INSERT INTO chat_members (chat_id, user_id) VALUES ($1, $2), ($1, $3)', [direct, manager, nina]);

  const say = async (chat: string, author: string, minutesAgo: number, body: string, more: { event?: object; replyTo?: string; record?: ['appointment' | 'client', string] } = {}) => {
    const id = await one(
      `INSERT INTO chat_messages (chat_id, author_user_id, body, event, reply_to_id, created_at) VALUES ($1, $2, $3, $4, $5, now() - make_interval(mins => $6)) RETURNING id`,
      [chat, author, body, more.event ? JSON.stringify(more.event) : null, more.replyTo ?? null, minutesAgo],
    );
    if (more.record) await db.query('INSERT INTO chat_message_records (message_id, position, entity_type, entity_id) VALUES ($1, 0, $2, $3)', [id, ...more.record]);
    await db.query('UPDATE chats SET last_message_at = now() - make_interval(mins => $2) WHERE id = $1', [chat, minutesAgo]);
    return id;
  };
  await say(group, scheduler, 1500, '', { event: { type: 'created' } });
  await say(group, scheduler, 1490, 'Morning all. Please share the session here when you ask about one, so we all mean the same one.');
  const asked = await say(group, nina, 42, 'Can someone take this one? I have a meeting at the school.', { record: ['appointment', session] });
  await say(group, sam, 38, 'I can, if it starts 15 minutes later.', { replyTo: asked });
  const yes = await say(group, scheduler, 35, 'That works for the family. I’ll move it to Sam.', { replyTo: asked });
  await db.query(`INSERT INTO chat_reactions (message_id, user_id, emoji) VALUES ($1, $2, '👍'), ($1, $3, '👍')`, [yes, nina, sam]);
  await say(direct, nina, 12, 'Do you have the new goals for this client?', { record: ['client', client] });
  await db.query('UPDATE chat_members m SET last_read_seq = (SELECT max(seq) FROM chat_messages WHERE chat_id = m.chat_id) WHERE m.chat_id = $1 AND m.user_id <> $2', [group, manager]);
}
