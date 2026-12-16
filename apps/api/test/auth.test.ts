import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserModel } from '../src/models/user.model.js';
import { RefreshTokenModel } from '../src/models/refreshToken.model.js';
import { SettingModel } from '../src/models/setting.model.js';
import { clearSettingsCache } from '../src/services/settings.service.js';
import {
  PASSWORD,
  api,
  createSchool,
  createUser,
  loginAs,
  refreshCookieValue,
  setupDb,
  teardownDb,
} from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

const parentBody = (email: string) => ({
  firstName: 'Amel',
  lastName: 'Ben Salah',
  email,
  password: 'Una-Famiglia-77',
  language: 'fr',
  acceptTerms: true,
});

describe('parent registration', () => {
  it('creates an active parent and opens a session', async () => {
    const res = await api()
      .post('/api/v1/auth/register/parent')
      .send(parentBody('Amel@Example.tn'));
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      role: 'parent',
      status: 'active',
      email: 'amel@example.tn',
    });
    expect(res.body.accessToken).toBeTypeOf('string');
    expect(res.body.user.passwordHash).toBeUndefined();
    const cookie = (res.headers['set-cookie'] as unknown as string[]).join(';');
    expect(cookie).toMatch(/kc_rt=.+HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
  });

  it('refuses a duplicate email', async () => {
    const res = await api()
      .post('/api/v1/auth/register/parent')
      .send(parentBody('amel@example.tn'));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('rejects weak passwords and missing consent', async () => {
    const weak = await api()
      .post('/api/v1/auth/register/parent')
      .send({ ...parentBody('x@example.tn'), password: '1234567890' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_FAILED');
    const noTerms = await api()
      .post('/api/v1/auth/register/parent')
      .send({ ...parentBody('y@example.tn'), acceptTerms: false });
    expect(noTerms.status).toBe(400);
  });

  it('cannot be used to create other roles (mass assignment)', async () => {
    const res = await api()
      .post('/api/v1/auth/register/parent')
      .send({ ...parentBody('sneaky@example.tn'), role: 'admin', status: 'active' });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('parent');
  });

  it('is refused when parent sign-up is closed', async () => {
    await SettingModel.create({ key: 'parentSignupOpen', value: false });
    clearSettingsCache();
    const res = await api()
      .post('/api/v1/auth/register/parent')
      .send(parentBody('closed@example.tn'));
    expect(res.status).toBe(403);
    await SettingModel.deleteOne({ key: 'parentSignupOpen' });
    clearSettingsCache();
  });
});

describe('teacher registration', () => {
  it('creates a pending teacher who cannot sign in yet', async () => {
    const school = await createSchool();
    const res = await api()
      .post('/api/v1/auth/register/teacher')
      .send({
        firstName: 'Sami',
        lastName: 'Trabelsi',
        email: 'sami@example.tn',
        phone: '+21698123456',
        password: 'Teach-Tunisia-9',
        schoolId: String(school._id),
        grades: [3, 4],
        subjects: ['arabic', 'mathematics'],
        acceptTerms: true,
      });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      role: 'teacher',
      status: 'pending',
      subjects: ['arabic', 'mathematics'],
    });
    expect(res.body.accessToken).toBeUndefined();

    const login = await api()
      .post('/api/v1/auth/login')
      .send({ identifier: 'sami@example.tn', password: 'Teach-Tunisia-9' });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('ACCOUNT_PENDING');
  });

  it('refuses an unknown school and unknown subjects', async () => {
    const base = {
      firstName: 'Sami',
      lastName: 'Trabelsi',
      email: 'sami2@example.tn',
      phone: '98123456',
      password: 'Teach-Tunisia-9',
      grades: [3],
      acceptTerms: true,
    };
    const unknownSchool = await api()
      .post('/api/v1/auth/register/teacher')
      .send({ ...base, schoolId: '507f1f77bcf86cd799439011', subjects: ['arabic'] });
    expect(unknownSchool.status).toBe(400);
    const school = await createSchool();
    const badSubject = await api()
      .post('/api/v1/auth/register/teacher')
      .send({ ...base, schoolId: String(school._id), subjects: ['astrology'] });
    expect(badSubject.status).toBe(400);
  });
});

describe('login', () => {
  it('signs a student in with a username', async () => {
    const student = await createUser('student');
    const { user } = await loginAs(student.username!);
    expect(user.role).toBe('student');
  });

  it('gives the same error for unknown user and wrong password', async () => {
    const parent = await createUser('parent');
    const wrong = await api()
      .post('/api/v1/auth/login')
      .send({ identifier: parent.email, password: 'nope-nope-nope' });
    const unknown = await api()
      .post('/api/v1/auth/login')
      .send({ identifier: 'ghost@example.tn', password: 'nope-nope-nope' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
  });

  it('locks the account after too many failures', async () => {
    const parent = await createUser('parent');
    for (let i = 0; i < 5; i++) {
      await api()
        .post('/api/v1/auth/login')
        .send({ identifier: parent.email, password: 'wrong-password-x' });
    }
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ identifier: parent.email, password: PASSWORD });
    expect(res.status).toBe(423);
    expect(res.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('refuses suspended accounts', async () => {
    const parent = await createUser('parent', { status: 'suspended' });
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ identifier: parent.email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });

  it('blocks NoSQL operator injection', async () => {
    const res = await api()
      .post('/api/v1/auth/login')
      .send({ identifier: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(400);
  });

  it('rate limits sign-in attempts on one account', async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) {
      const r = await api()
        .post('/api/v1/auth/login')
        .set('x-test-rate-limit', 'on')
        .send({ identifier: 'rl@example.tn', password: 'whatever-123' });
      last = r.status;
    }
    expect(last).toBe(429);
    // Another account from the same IP (a school network) is not blocked.
    const other = await api()
      .post('/api/v1/auth/login')
      .set('x-test-rate-limit', 'on')
      .send({ identifier: 'other@example.tn', password: 'whatever-123' });
    expect(other.status).toBe(401);
  });
});

describe('sessions', () => {
  it('returns the current user with a valid token, 401 otherwise', async () => {
    const parent = await createUser('parent');
    const { token } = await loginAs(parent.email!);
    const me = await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(parent.email);
    expect((await api().get('/api/v1/auth/me')).status).toBe(401);
    expect(
      (await api().get('/api/v1/auth/me').set('Authorization', 'Bearer abc.def.ghi')).status,
    ).toBe(401);
  });

  it('rotates refresh tokens and detects reuse', async () => {
    const parent = await createUser('parent');
    const { cookie } = await loginAs(parent.email!);
    const first = refreshCookieValue(cookie);

    const r1 = await api().post('/api/v1/auth/refresh').set('Cookie', first);
    expect(r1.status).toBe(200);
    const second = refreshCookieValue(r1.headers['set-cookie'] as unknown as string[]);
    expect(second).not.toBe(first);

    // Replaying the first token revokes the whole family, including the second.
    const replay = await api().post('/api/v1/auth/refresh').set('Cookie', first);
    expect(replay.status).toBe(401);
    const afterReuse = await api().post('/api/v1/auth/refresh').set('Cookie', second);
    expect(afterReuse.status).toBe(401);
  });

  it('logout revokes the refresh token', async () => {
    const parent = await createUser('parent');
    const { cookie } = await loginAs(parent.email!);
    const rt = refreshCookieValue(cookie);
    expect((await api().post('/api/v1/auth/logout').set('Cookie', rt)).status).toBe(204);
    expect((await api().post('/api/v1/auth/refresh').set('Cookie', rt)).status).toBe(401);
  });

  it('logout-all invalidates existing access tokens immediately', async () => {
    const parent = await createUser('parent');
    const { token } = await loginAs(parent.email!);
    expect(
      (await api().post('/api/v1/auth/logout-all').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(204);
    expect(
      (await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(401);
    expect(
      await RefreshTokenModel.countDocuments({ user: parent._id, revokedAt: { $exists: false } }),
    ).toBe(0);
  });

  it('change-password requires the current password and revokes old sessions', async () => {
    const parent = await createUser('parent');
    const { token } = await loginAs(parent.email!);
    const bad = await api()
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'wrong-one-xx', newPassword: 'Brand-New-Pass-1' });
    expect(bad.status).toBe(401);
    const ok = await api()
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: PASSWORD, newPassword: 'Brand-New-Pass-1' });
    expect(ok.status).toBe(200);
    expect(
      (await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(401);
    await loginAs(parent.email!, 'Brand-New-Pass-1');
  });

  it('updates own profile but not role', async () => {
    const parent = await createUser('parent');
    const { token } = await loginAs(parent.email!);
    const res = await api()
      .patch('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ language: 'en', phone: '+21622333444', role: 'admin' });
    expect(res.status).toBe(200);
    expect(res.body.user.language).toBe('en');
    expect(res.body.user.phone).toBe('+21622333444');
    expect((await UserModel.findById(parent._id))!.role).toBe('parent');
  });

  it('refuses state-changing requests from foreign origins', async () => {
    const res = await api()
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://evil.example')
      .send();
    expect(res.status).toBe(403);
  });
});
