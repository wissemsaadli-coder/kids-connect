import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SettingModel } from '../src/models/setting.model.js';
import { UserModel } from '../src/models/user.model.js';
import { clearSettingsCache } from '../src/services/settings.service.js';
import {
  base32Encode,
  generateRecoveryCodes,
  otpauthUri,
  stepAt,
  totpAt,
  verifyTotp,
} from '../src/lib/totp.js';
import {
  PASSWORD,
  api,
  createSchool,
  createUser,
  lastEmail,
  loginAs,
  setupDb,
  teardownDb,
} from './helpers.js';

beforeAll(async () => {
  await setupDb();
  // The requirement is on by default; helpers turn it off for the other test files.
  await SettingModel.deleteOne({ key: 'twoFactorRequired' });
  clearSettingsCache();
});
afterAll(teardownDb);
afterEach(() => vi.restoreAllMocks());

/** Moves the clock forward so the next 30-second code can be used. */
function advance(seconds: number) {
  const now = Date.now() + seconds * 1000;
  vi.spyOn(Date, 'now').mockReturnValue(now);
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const code = (secret: string, offset = 0) => totpAt(secret, stepAt() + offset);

async function turnOn(token: string) {
  const setup = await api().post('/api/v1/auth/2fa/setup').set(bearer(token));
  expect(setup.status).toBe(200);
  const secret = setup.body.secret as string;
  const on = await api()
    .post('/api/v1/auth/2fa/enable')
    .set(bearer(token))
    .send({ code: code(secret) });
  expect(on.status).toBe(200);
  return {
    secret,
    token: on.body.accessToken as string,
    recoveryCodes: on.body.recoveryCodes as string[],
  };
}

async function signIn(identifier: string, secondFactor: string) {
  const first = await api().post('/api/v1/auth/login').send({ identifier, password: PASSWORD });
  expect(first.status).toBe(200);
  expect(first.body.twoFactorRequired).toBe(true);
  return api()
    .post('/api/v1/auth/login/2fa')
    .send({ ticket: first.body.ticket, code: secondFactor });
}

describe('one-time codes (RFC 6238)', () => {
  it('matches the RFC test vector and accepts one step of drift', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    // RFC 6238 appendix B, T = 59 s: 94287082 (8 digits), so 287082 with 6.
    expect(totpAt(secret, 1)).toBe('287082');
    expect(verifyTotp(secret, '287082', -1, 59_000)).toBe(1);
    expect(verifyTotp(secret, '287082', -1, 89_000)).toBe(1); // 30 s late still works
    expect(verifyTotp(secret, '287082', -1, 150_000)).toBeUndefined();
    expect(verifyTotp(secret, '287082', 1, 59_000)).toBeUndefined(); // already used
    expect(verifyTotp(secret, '28708', -1, 59_000)).toBeUndefined();
  });

  it('builds an authenticator link and distinct recovery codes', () => {
    expect(otpauthUri('a@b.tn', 'ABC')).toBe(
      'otpauth://totp/Kids%20Connect%3Aa%40b.tn?secret=ABC&issuer=Kids+Connect&algorithm=SHA1&digits=6&period=30',
    );
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
  });
});

describe('two-step sign-in', () => {
  it('makes admins set it up before anything else, then asks for a code at sign-in', async () => {
    const admin = await createUser('admin');
    const { token } = await loginAs(admin.email!);
    const blocked = await api().get('/api/v1/admin/users').set(bearer(token));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('TWO_FACTOR_REQUIRED');
    expect((await api().get('/api/v1/auth/me').set(bearer(token))).status).toBe(200);
    const st = await api().get('/api/v1/auth/2fa').set(bearer(token));
    expect(st.body.twoFactor).toMatchObject({ enabled: false, required: true });

    const setup = await api().post('/api/v1/auth/2fa/setup').set(bearer(token));
    expect(setup.headers['cache-control']).toBe('no-store');
    expect(setup.body.uri).toContain(`secret=${setup.body.secret}`);
    const wrong = await api()
      .post('/api/v1/auth/2fa/enable')
      .set(bearer(token))
      .send({ code: '000000' === code(setup.body.secret) ? '111111' : '000000' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('TWO_FACTOR_INVALID');

    const firstCode = code(setup.body.secret);
    const on = await api()
      .post('/api/v1/auth/2fa/enable')
      .set(bearer(token))
      .send({ code: firstCode });
    expect(on.status).toBe(200);
    expect(on.body.recoveryCodes).toHaveLength(10);
    expect(on.body.user.twoFactorEnabled).toBe(true);
    expect(lastEmail(admin.email!).kind).toBe('two_factor_on');
    // The old session ended; the new one works.
    expect((await api().get('/api/v1/auth/me').set(bearer(token))).status).toBe(401);
    expect((await api().get('/api/v1/admin/users').set(bearer(on.body.accessToken))).status).toBe(
      200,
    );

    // The secret and recovery codes are never stored in clear.
    const stored = await UserModel.findById(admin._id)
      .select('+twoFactorSecretEnc +twoFactorRecovery')
      .lean();
    expect(stored!.twoFactorSecretEnc).not.toContain(setup.body.secret);
    expect(stored!.twoFactorRecovery).not.toContain(on.body.recoveryCodes[0]);

    // Password alone gives a ticket, no session cookie and no access token.
    const first = await api()
      .post('/api/v1/auth/login')
      .send({ identifier: admin.email, password: PASSWORD });
    expect(first.body).toEqual({ twoFactorRequired: true, ticket: expect.any(String) });
    expect(first.headers['set-cookie']).toBeUndefined();
    // The ticket is not an access token.
    expect((await api().get('/api/v1/auth/me').set(bearer(first.body.ticket))).status).toBe(401);
    // The code used to turn it on cannot be used again.
    const replay = await api()
      .post('/api/v1/auth/login/2fa')
      .send({ ticket: first.body.ticket, code: firstCode });
    expect(replay.status).toBe(401);

    advance(30);
    const ok = await api()
      .post('/api/v1/auth/login/2fa')
      .send({ ticket: first.body.ticket, code: code(setup.body.secret) });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toEqual(expect.any(String));
    expect(ok.headers['set-cookie']).toBeDefined();
  });

  it('accepts each recovery code once and locks the account after too many wrong codes', async () => {
    const school = await createSchool();
    const director = await createUser('director', { directorProfile: { school: school._id } });
    const { recoveryCodes } = await turnOn((await loginAs(director.email!)).token);

    const rec = recoveryCodes[0]!.toUpperCase();
    expect((await signIn(director.email!, rec)).status).toBe(200);
    expect((await signIn(director.email!, rec)).status).toBe(401);
    const st = await api()
      .get('/api/v1/auth/2fa')
      .set(bearer((await signIn(director.email!, recoveryCodes[1]!)).body.accessToken));
    expect(st.body.twoFactor.recoveryCodesLeft).toBe(8);

    for (let i = 0; i < 4; i++) {
      expect((await signIn(director.email!, '12345678')).status).toBe(401);
    }
    const locked = await signIn(director.email!, '87654321');
    expect(locked.status).toBe(401);
    const after = await api()
      .post('/api/v1/auth/login')
      .send({ identifier: director.email, password: PASSWORD });
    expect(after.status).toBe(423);
  });

  it('lets a teacher turn it off with password and code, but not a director', async () => {
    const school = await createSchool();
    const teacher = await createUser('teacher', { teacherProfile: { school: school._id } });
    const t = await turnOn((await loginAs(teacher.email!)).token);
    advance(30);
    const off = await api()
      .post('/api/v1/auth/2fa/disable')
      .set(bearer(t.token))
      .send({ password: PASSWORD, code: code(t.secret) });
    expect(off.status).toBe(200);
    expect(off.body.twoFactor.enabled).toBe(false);
    expect(lastEmail(teacher.email!).kind).toBe('two_factor_off');
    const plain = await loginAs(teacher.email!);
    expect(plain.token).toEqual(expect.any(String));

    const director = await createUser('director', { directorProfile: { school: school._id } });
    const d = await turnOn((await loginAs(director.email!)).token);
    advance(30);
    const refused = await api()
      .post('/api/v1/auth/2fa/disable')
      .set(bearer(d.token))
      .send({ password: PASSWORD, code: code(d.secret) });
    expect(refused.status).toBe(403);
  });

  it('gives new recovery codes only with a current code', async () => {
    const parent = await createUser('parent');
    const p = await turnOn((await loginAs(parent.email!)).token);
    const bad = await api()
      .post('/api/v1/auth/2fa/recovery-codes')
      .set(bearer(p.token))
      .send({ code: '99999999' });
    expect(bad.status).toBe(401);
    advance(30);
    const fresh = await api()
      .post('/api/v1/auth/2fa/recovery-codes')
      .set(bearer(p.token))
      .send({ code: code(p.secret) });
    expect(fresh.status).toBe(200);
    expect(fresh.body.recoveryCodes).toHaveLength(10);
    vi.restoreAllMocks();
    expect((await signIn(parent.email!, p.recoveryCodes[2]!)).status).toBe(401);
    expect((await signIn(parent.email!, fresh.body.recoveryCodes[0])).status).toBe(200);
  });

  it('lets another admin reset it, which ends the sessions', async () => {
    const a1 = await turnOn((await loginAs((await createUser('admin')).email!)).token);
    const school = await createSchool();
    const director = await createUser('director', { directorProfile: { school: school._id } });
    const d = await turnOn((await loginAs(director.email!)).token);

    const me = (await api().get('/api/v1/auth/me').set(bearer(a1.token))).body.user.id as string;
    const self = await api()
      .post(`/api/v1/admin/users/${me}/two-factor/reset`)
      .set(bearer(a1.token));
    expect(self.status).toBe(403);
    const byDirector = await api()
      .post(`/api/v1/admin/users/${String(director._id)}/two-factor/reset`)
      .set(bearer(d.token));
    expect(byDirector.status).toBe(403);

    const reset = await api()
      .post(`/api/v1/admin/users/${String(director._id)}/two-factor/reset`)
      .set(bearer(a1.token));
    expect(reset.status).toBe(200);
    expect(reset.body.user.twoFactorEnabled).toBe(false);
    expect((await api().get('/api/v1/auth/me').set(bearer(d.token))).status).toBe(401);
    // Next sign-in is password only, then setup is required again.
    const again = await loginAs(director.email!);
    const res = await api().get('/api/v1/teachers').set(bearer(again.token));
    expect(res.body.error?.code).toBe('TWO_FACTOR_REQUIRED');
  });

  it('is not offered to students, and the admin switch lifts the requirement', async () => {
    const student = await createUser('student');
    const { token } = await loginAs(student.username!);
    expect((await api().post('/api/v1/auth/2fa/setup').set(bearer(token))).status).toBe(403);

    await SettingModel.create({ key: 'twoFactorRequired', value: false });
    clearSettingsCache();
    const admin = await createUser('admin');
    const t = (await loginAs(admin.email!)).token;
    expect((await api().get('/api/v1/admin/users').set(bearer(t))).status).toBe(200);
    await SettingModel.deleteOne({ key: 'twoFactorRequired' });
    clearSettingsCache();
  });

  it('refuses a ticket after the account signed out everywhere', async () => {
    const parent = await createUser('parent');
    const p = await turnOn((await loginAs(parent.email!)).token);
    const first = await api()
      .post('/api/v1/auth/login')
      .send({ identifier: parent.email, password: PASSWORD });
    await api().post('/api/v1/auth/logout-all').set(bearer(p.token));
    advance(30);
    const res = await api()
      .post('/api/v1/auth/login/2fa')
      .send({ ticket: first.body.ticket, code: code(p.secret) });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});
