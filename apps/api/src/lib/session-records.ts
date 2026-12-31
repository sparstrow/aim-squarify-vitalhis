import type { DbClient } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import type { AuditCtx } from './auto-sessions.ts';

/** A session created again in Clockify (`to`) takes the place of the old one (`from`): its notes and its cards in Team chat go with it. */
export async function moveSessionRecords(tx: DbClient, ctx: AuditCtx, from: string, to: string): Promise<void> {
  const notes = await tx.query(`UPDATE notes SET entity_id = $2 WHERE entity_type = 'appointment' AND entity_id = $1`, [from, to]);
  if (notes.rowCount) await writeAudit(tx, { ...ctx, action: 'notes.moved', outcome: 'success', entityType: 'appointment', entityId: to, metadata: { count: notes.rowCount, from } });
  // Cards of it in Team chat keep opening the right session.
  const cards = await tx.query(`UPDATE chat_message_records SET entity_id = $2 WHERE entity_type = 'appointment' AND entity_id = $1`, [from, to]);
  // Also in messages that haven't gone out yet.
  const waiting = await tx.query(`UPDATE chat_scheduled_records SET entity_id = $2 WHERE entity_type = 'appointment' AND entity_id = $1`, [from, to]);
  const count = (cards.rowCount ?? 0) + (waiting.rowCount ?? 0);
  if (count) await writeAudit(tx, { ...ctx, action: 'chat.records_moved', outcome: 'success', entityType: 'appointment', entityId: to, metadata: { count, from } });
}
