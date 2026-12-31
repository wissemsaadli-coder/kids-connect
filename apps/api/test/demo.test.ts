import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '@kc/shared';
import { api, loginAs, setupDb, teardownDb } from './helpers.js';
import { env } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import request from 'supertest';
import { SettingModel } from '../src/models/setting.model.js';
import { UserModel } from '../src/models/user.model.js';
import { AuditLogModel } from '../src/models/auditLog.model.js';
import { addDemoPictures, demoId, resetDemo } from '../src/services/demo.service.js';

let demo: ReturnType<typeof createApp>;
const v1 = '/api/v1';
const signIn = (identifier: string) => loginAs(identifier, DEMO_PASSWORD).then((r) => r.token);

beforeAll(async () => {
  await setupDb();
  await resetDemo();
  await addDemoPictures();
  env.DEMO_MODE = true;
  demo = createApp();
});
afterAll(async () => {
  env.DEMO_MODE = false;
  await teardownDb();
});

describe('demo data', () => {
  it.each(DEMO_ACCOUNTS.map((a) => [a.identifier, a] as const))('signs in %s', async (_i, a) => {
    const { token, user } = await loginAs(a.identifier, DEMO_PASSWORD);
    expect(user.role).toBe(a.role);
    expect(`${user.firstName} ${user.lastName}`).toBe(a.name);
    if (user.status !== 'active') return;
    // No forced two-step sign-in: every page works at once.
    const res = await api().get(`${v1}/notifications`).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
  });

  it('fills the pages of a pupil and a parent', async () => {
    const pupil = await signIn('student.demo');
    const get = async (path: string, token: string) =>
      (await api().get(`${v1}${path}`).set('Authorization', `Bearer ${token}`)).body;
    expect((await get('/courses', pupil)).items).toHaveLength(3);
    // Everything published is listed; the draft exam is not.
    expect((await get('/assignments', pupil)).items).toHaveLength(6);
    const parent = await signIn('parent@demo.tn');
    expect(JSON.stringify(await get('/children', parent))).toContain('Amira');
    expect((await get('/messages/conversations', parent)).items).toHaveLength(2);
  });

  it('starts fresh again with the same ids, and keeps visitors signed in', async () => {
    const { token } = await loginAs('teacher@demo.tn', DEMO_PASSWORD);
    await UserModel.create({
      role: 'parent',
      firstName: 'A',
      lastName: 'Visitor',
      email: 'visitor@example.tn',
      passwordHash: 'x',
    });
    await resetDemo();
    expect(await UserModel.exists({ email: 'visitor@example.tn' })).toBeNull();
    const me = await api().get(`${v1}/auth/me`).set('Authorization', `Bearer ${token}`);
    expect(me.body.user.id).toBe(String(demoId('teacher@demo.tn')));
  });

  it('refuses to wipe a database that was not empty the first time', async () => {
    await SettingModel.deleteMany({ key: 'demoDatabase' });
    await expect(resetDemo()).rejects.toThrow(/own empty database/);
    expect(await UserModel.countDocuments()).toBeGreaterThan(10);
    await SettingModel.create({ key: 'demoDatabase', value: true });
  });
});

describe('demo locks', () => {
  const send = (
    method: 'post' | 'patch' | 'put' | 'delete',
    path: string,
    token: string,
    body = {},
  ) => request(demo)[method](`${v1}${path}`).set('Authorization', `Bearer ${token}`).send(body);

  it('protects shared accounts and platform settings', async () => {
    const admin = await signIn('admin@demo.tn');
    const pupil = String(demoId('student.demo'));
    for (const [method, path] of [
      ['post', '/auth/register/parent'],
      ['post', '/auth/forgot-password'],
      ['post', '/auth/change-password'],
      ['post', '/AUTH/Logout-All/'],
      ['post', '/auth/2fa/setup'],
      ['post', '/auth/me/delete'],
      ['patch', '/admin/settings'],
      ['put', '/admin/mail'],
      ['delete', `/admin/users/${pupil}`],
      ['patch', `/admin/users/${pupil.toUpperCase()}/status`],
      ['delete', `/admin/users/%${pupil.charCodeAt(0).toString(16)}${pupil.slice(1)}`],
      ['post', `/children/${pupil}/reset-password`],
    ] as const) {
      const res = await send(method, path, admin);
      expect(res.body.error?.code, `${method} ${path}`).toBe('DEMO_LOCKED');
    }
  });

  it('still lets visitors try real actions', async () => {
    const director = await signIn('director@demo.tn');
    const id = String(demoId('applicant1'));
    const res = await send('post', `/teachers/${id}/review`, director, { decision: 'approve' });
    expect(res.status).toBe(200);
    expect((await UserModel.findById(id))?.status).toBe('active');
  });

  it('never locks an account after wrong passwords', async () => {
    for (let i = 0; i < 6; i++)
      await request(demo)
        .post(`${v1}/auth/login`)
        .send({ identifier: 'parent@demo.tn', password: 'wrong-password' });
    await signIn('parent@demo.tn');
    expect(await AuditLogModel.exists({ action: 'auth.locked' })).toBeNull();
  });

  it('has no demo locks on the normal platform', async () => {
    const res = await api().post(`${v1}/auth/forgot-password`).send({ email: 'nobody@example.tn' });
    expect(res.status).toBe(202);
  });
});
