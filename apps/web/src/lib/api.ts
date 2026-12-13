import { apiErrorSchema } from '@vitalhis/shared';

/** Empty in development (Vite proxies /api). Set when the API is on another origin. */
const API_BASE = import.meta.env.VITE_API_URL ?? '';

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;
/** Called when a signed-in request comes back 401 (session ended server-side). */
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
};

async function request(path: string, opts: RequestOptions = {}): Promise<Response> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  // Required by the API on every state-changing request (CSRF defence).
  if (method !== 'GET') headers['x-vitalhis-csrf'] = '1';

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      method,
      headers,
      credentials: 'include',
      cache: 'no-store',
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch {
    throw new ApiRequestError(0, 'network', "Can't reach the server. Check your connection and try again.");
  }

  if (!res.ok) {
    const data: unknown = await res.json().catch(() => null);
    const parsed = apiErrorSchema.safeParse(data);
    const err = parsed.success
      ? new ApiRequestError(res.status, parsed.data.error.code, parsed.data.error.message)
      : new ApiRequestError(res.status, 'unknown', 'Something went wrong. Please try again.');
    if (res.status === 401 && !path.startsWith('/auth/')) onUnauthorized?.();
    throw err;
  }
  return res;
}

export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await request(path, opts);
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  return data as T;
}

/** POST to a file-returning endpoint (e.g. .xlsx export) with the same auth, CSRF and error handling as `api()`. */
export async function apiBlob(path: string, body: unknown): Promise<Blob> {
  const res = await request(path, { method: 'POST', body });
  return res.blob();
}

/** Save a Blob as a browser download using a temporary object URL and revoke it afterwards. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
