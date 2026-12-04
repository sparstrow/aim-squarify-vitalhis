import { afterAll, beforeAll, expect, it } from 'vitest';
import { migrate } from '../src/db/migrate.ts';
import { setup, type TestCtx } from './helpers.ts';

let t: TestCtx;
beforeAll(async () => (t = await setup()));
afterAll(async () => t?.close());

it('is idempotent', async () => {
  expect(await migrate(t.db)).toBe(0);
});

it('refuses a migration that was edited after being applied', async () => {
  await t.db.query(`UPDATE schema_migrations SET checksum = 'tampered' WHERE version = '0001_foundation.sql'`);
  await expect(migrate(t.db)).rejects.toThrow(/edited after being applied/);
});
