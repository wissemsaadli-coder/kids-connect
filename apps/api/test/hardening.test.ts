import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { logUrl } from '../src/app.js';
import { api, createUser, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

describe('hardening', () => {
  it('never writes signed file links to the log', () => {
    expect(logUrl('/api/v1/media/abc.123.def')).toBe('/api/v1/media/[redacted]');
    expect(logUrl('/api/v1/media/abc.123.def?x=1')).toBe('/api/v1/media/[redacted]?x=1');
    expect(logUrl('/api/v1/classes/123')).toBe('/api/v1/classes/123');
  });

  it('keeps personal data out of caches and refuses to be framed', async () => {
    const u = await createUser('teacher');
    const { token } = await loginAs(u.email!);
    const res = await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
