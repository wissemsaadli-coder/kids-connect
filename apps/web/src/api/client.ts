import type { ApiErrorBody, ErrorCode } from '@kc/shared';

const BASE = import.meta.env.VITE_API_URL ?? '/api/v1';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/**
 * The access token lives only in memory (never localStorage) so injected
 * scripts cannot read it from storage. The refresh token is an httpOnly
 * cookie the browser sends to /auth/refresh only.
 */
let accessToken: string | null = null;
let onSessionLost: (() => void) | null = null;
let refreshing: Promise<boolean> | null = null;

export const tokenStore = {
  set(token: string | null) {
    accessToken = token;
  },
  get: () => accessToken,
  onSessionLost(cb: () => void) {
    onSessionLost = cb;
  },
};

async function parse<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    throw new ApiError(
      res.status,
      err?.code ?? 'INTERNAL',
      err?.message ?? res.statusText,
      err?.details,
    );
  }
  return body as T;
}

/** Single-flight refresh: parallel 401s share one refresh call. */
export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then(async (res) => {
      if (!res.ok) return false;
      const data = (await res.json()) as { accessToken: string };
      accessToken = data.accessToken;
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  signal?: AbortSignal;
}

export async function api<T>(path: string, opts: RequestOptions = {}, retried = false): Promise<T> {
  const url = new URL(`${BASE}${path}`, window.location.origin);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  }
  const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData;
  const headers: Record<string, string> = { Accept: 'application/json' };
  // The browser sets the multipart boundary itself for FormData.
  if (opts.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    headers,
    body: isForm
      ? (opts.body as FormData)
      : opts.body !== undefined
        ? JSON.stringify(opts.body)
        : undefined,
    credentials: 'include',
    signal: opts.signal,
  });

  if (res.status === 401 && !retried && accessToken && !path.startsWith('/auth/')) {
    if (await refreshSession()) return api<T>(path, opts, true);
    accessToken = null;
    onSessionLost?.();
  }
  return parse<T>(res);
}

/**
 * Downloads a private file with the access token. Files are never linked
 * directly, so they cannot be opened without a valid session.
 */
export async function apiBlob(path: string, retried = false): Promise<Blob> {
  const res = await fetch(new URL(`${BASE}${path}`, window.location.origin), {
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    credentials: 'include',
  });
  if (res.status === 401 && !retried && accessToken) {
    if (await refreshSession()) return apiBlob(path, true);
  }
  if (!res.ok) return parse<never>(res);
  return res.blob();
}

/** File URLs from the API start with /api/v1; point them at the configured API address. */
export function mediaSrc(url: string): string {
  return url.startsWith('/api/v1/') ? `${BASE}${url.slice('/api/v1'.length)}` : url;
}

/**
 * Reads a Server-Sent Events stream with fetch, so the access token goes in
 * a header (EventSource cannot send one). Resolves when the stream ends;
 * refreshes the session once if the token was refused.
 */
export async function readEventStream(
  path: string,
  onEvent: (event: string, data: string) => void,
  signal: AbortSignal,
  retried = false,
): Promise<void> {
  const res = await fetch(new URL(`${BASE}${path}`, window.location.origin), {
    headers: {
      Accept: 'text/event-stream',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    credentials: 'include',
    signal,
  });
  if (res.status === 401 && !retried) {
    if (await refreshSession()) return readEventStream(path, onEvent, signal, true);
  }
  if (!res.ok || !res.body) throw new ApiError(res.status, 'INTERNAL', 'stream failed');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7);
        else if (line.startsWith('data: ')) data.push(line.slice(6));
      }
      if (data.length) onEvent(event, data.join('\n'));
    }
  }
}
