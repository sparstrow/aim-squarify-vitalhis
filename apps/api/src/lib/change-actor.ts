import { AsyncLocalStorage } from 'node:async_hooks';
import type pg from 'pg';

/**
 * Who a transaction's changes are logged against in `record_changes`. The API sets it for each
 * request and job; `withTransaction` hands it to the database, where the trigger reads it.
 */
export interface ChangeActor {
  email: string | null;
  source: string;
}

export const changeActor = new AsyncLocalStorage<() => ChangeActor>();

/** Call inside a transaction. The settings end with it, so a pooled connection never carries them over. */
export async function markActor(client: pg.ClientBase, actor: ChangeActor | undefined = changeActor.getStore()?.()) {
  if (!actor) return;
  await client.query(`SELECT set_config('vitalhis.actor', $1, true), set_config('vitalhis.source', $2, true)`, [actor.email ?? '', actor.source]);
}
