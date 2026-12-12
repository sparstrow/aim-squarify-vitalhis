import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type TestCtx } from './helpers.ts';

// Production: the API serves the built web app on the same origin.
describe('serving the web app', () => {
  let t: TestCtx;
  beforeAll(async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vitalhis-web-'));
    mkdirSync(path.join(dir, 'assets'));
    writeFileSync(path.join(dir, 'index.html'), '<!doctype html><div id="root"></div>');
    writeFileSync(path.join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
    t = await setup({ WEB_DIST: dir });
  });
  afterAll(async () => t?.close());

  it('serves index.html for app routes, fingerprinted assets for a year, and keeps /api answers uncached JSON', async () => {
    const page = await t.app.inject({ method: 'GET', url: '/clients/profile?tab=proposal' });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['cache-control']).toBe('no-cache');

    const asset = await t.app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['cache-control']).toContain('immutable');

    const api = await t.app.inject({ method: 'GET', url: '/api/nope' });
    expect(api.statusCode).toBe(404);
    expect(api.json()).toEqual({ error: { code: 'not_found', message: 'Not found.' } });
    expect(api.headers['cache-control']).toBe('no-store');
  });
});
