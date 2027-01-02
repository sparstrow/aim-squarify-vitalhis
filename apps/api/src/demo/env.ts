/**
 * The demo copy of the app (for Knowledge center screenshots): the same code against a separate
 * database, `<dev database>_demo`, filled with made-up people only. It never talks to Clockify:
 * a stand-in client reads and writes the demo database instead. Local development only.
 */
export const DEMO_WORKSPACE = 'demo-ws';
export const DEMO_PORT = 3002;
/** A host of its own so its sign-in cookie never mixes with the dev app's (localhost:5173). */
export const DEMO_ORIGIN = 'http://demo.localhost:5174';

export function demoEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (base.NODE_ENV === 'production') throw new Error('The demo is for local development only.');
  if (!base.DATABASE_URL) throw new Error('Set DATABASE_URL in apps/api/.env first.');
  const url = new URL(base.DATABASE_URL);
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)) throw new Error('The demo only runs against a local database.');
  const name = url.pathname.slice(1) || 'postgres';
  url.pathname = `/${name.endsWith('_demo') ? name : `${name}_demo`}`;
  return {
    ...base,
    NODE_ENV: 'development',
    PORT: String(DEMO_PORT),
    DATABASE_URL: url.toString(),
    DATABASE_SSL: 'disable',
    WEB_ORIGIN: DEMO_ORIGIN,
    // A placeholder so the app treats Clockify as connected: the demo server always passes its stand-in,
    // so no real Clockify client is ever built from it.
    CLOCKIFY_API_KEY: 'demo-stand-in',
    CLOCKIFY_WORKSPACE_IDS: DEMO_WORKSPACE,
    CLOCKIFY_LOCATION_FIELD_ID: 'demo-location-field',
    CLOCKIFY_ROOM_FIELD_ID: 'demo-room-field',
    CLOCKIFY_STATUS_FIELD_ID: 'demo-status-field',
    CLOCKIFY_TYPE_FIELD_ID: 'demo-type-field',
    CLOCKIFY_FREE_FIELD_ID: 'demo-free-field',
    // The demo server passes a stand-in for Square too.
    SQUARE_ACCESS_TOKEN: '',
    SQUARE_LOCATION_ID: '',
  };
}
