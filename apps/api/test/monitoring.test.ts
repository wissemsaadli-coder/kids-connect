import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { trackJob } from '../src/lib/metrics.js';
import { api, createUser, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

const TOKEN = 'metrics-token-for-tests-0123456789abcdef';
const mutableEnv = env as { METRICS_TOKEN?: string };

describe('monitoring', () => {
  afterEach(() => {
    delete mutableEnv.METRICS_TOKEN;
  });

  it('reports what readiness depends on', async () => {
    const res = await api().get('/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready', checks: { database: 'ok' } });
  });

  it('has no /metrics without a token configured', async () => {
    expect((await api().get('/metrics')).status).toBe(404);
  });

  it('needs the exact bearer token', async () => {
    mutableEnv.METRICS_TOKEN = TOKEN;
    expect((await api().get('/metrics')).status).toBe(401);
    expect((await api().get('/metrics').set('Authorization', `Bearer ${TOKEN}x`)).status).toBe(401);
    expect((await api().get('/metrics').set('Authorization', TOKEN)).status).toBe(401);
  });

  it('reports requests by route pattern, never by id, and job runs', async () => {
    mutableEnv.METRICS_TOKEN = TOKEN;
    const u = await createUser('teacher');
    const { token } = await loginAs(u.email!);
    await api()
      .get('/api/v1/classes/0123456789abcdef01234567')
      .set('Authorization', `Bearer ${token}`);
    await trackJob('test_job', async () => 1);
    await expect(
      trackJob('test_job', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    const res = await api().get('/metrics').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const text = res.text;
    expect(text).toContain('route="/api/v1/classes/:id"');
    expect(text).not.toContain('0123456789abcdef01234567');
    await api().get('/no/such/page/12345');
    const again = await api().get('/metrics').set('Authorization', `Bearer ${TOKEN}`);
    expect(again.text).not.toContain('/no/such/page');
    expect(text).not.toContain(u.email!);
    expect(text).toMatch(/kc_job_runs_total\{[^}]*job="test_job"[^}]*result="ok"[^}]*\} 1/);
    expect(text).toMatch(/kc_job_runs_total\{[^}]*job="test_job"[^}]*result="error"[^}]*\} 1/);
    expect(text).toContain('process_cpu_seconds_total');
  });
});
