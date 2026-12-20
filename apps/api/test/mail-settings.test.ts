import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decrypt } from '../src/lib/crypto.js';
import { AuditLogModel } from '../src/models/auditLog.model.js';
import { SettingModel } from '../src/models/setting.model.js';
import { activeMailConfig } from '../src/services/mailSettings.service.js';
import { api, createUser, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const valid = {
  enabled: true,
  host: 'smtp.example.tn',
  port: 587,
  security: 'starttls',
  username: 'mailer@example.tn',
  password: 'S3cret-app-password',
  fromName: 'Kids Connect',
  fromAddress: 'no-reply@example.tn',
};

describe('mail server settings', () => {
  it('lets only admins read and change them', async () => {
    for (const role of ['director', 'teacher', 'parent'] as const) {
      const u = await createUser(role);
      const auth = bearer((await loginAs(u.email!)).token);
      expect((await api().get('/api/v1/admin/mail').set(auth)).status).toBe(403);
      expect((await api().put('/api/v1/admin/mail').set(auth).send(valid)).status).toBe(403);
      expect((await api().post('/api/v1/admin/mail/test').set(auth)).status).toBe(403);
    }
  });

  it('stores the password encrypted and never sends it back', async () => {
    const admin = await createUser('admin');
    const auth = bearer((await loginAs(admin.email!)).token);

    const empty = await api().get('/api/v1/admin/mail').set(auth);
    expect(empty.body.mail).toMatchObject({ enabled: false, hasPassword: false, source: 'none' });
    expect((await api().post('/api/v1/admin/mail/test').set(auth)).status).toBe(409);

    const saved = await api().put('/api/v1/admin/mail').set(auth).send(valid);
    expect(saved.status).toBe(200);
    expect(saved.body.mail).toMatchObject({
      enabled: true,
      host: 'smtp.example.tn',
      hasPassword: true,
      source: 'admin',
    });
    expect(JSON.stringify(saved.body)).not.toContain(valid.password);

    const row = await SettingModel.findOne({ key: 'mail' }).lean<{
      value: Record<string, string>;
    }>();
    expect(JSON.stringify(row)).not.toContain(valid.password);
    expect(decrypt(row!.value.passwordEnc!)).toBe(valid.password);
    expect((await activeMailConfig())?.password).toBe(valid.password);

    // Leaving the password out keeps it; "" removes it.
    const noPassword: Record<string, unknown> = { ...valid };
    delete noPassword.password;
    await api()
      .put('/api/v1/admin/mail')
      .set(auth)
      .send({ ...noPassword, port: 465, security: 'tls' });
    expect((await activeMailConfig())?.password).toBe(valid.password);
    expect((await activeMailConfig())?.port).toBe(465);
    const cleared = await api()
      .put('/api/v1/admin/mail')
      .set(auth)
      .send({ ...noPassword, password: '' });
    expect(cleared.body.mail.hasPassword).toBe(false);

    // Turned off: the server's own SMTP_URL (or nothing) is used again.
    await api()
      .put('/api/v1/admin/mail')
      .set(auth)
      .send({ ...noPassword, enabled: false });
    expect(await activeMailConfig()).toBeUndefined();
    expect((await activeMailConfig(true))?.host).toBe('smtp.example.tn');

    const test = await api().post('/api/v1/admin/mail/test').set(auth);
    expect(test.body).toEqual({ ok: true, to: admin.email });

    // The audit log records the change but never the password.
    const logs = await AuditLogModel.find({ action: 'settings.mail_updated' }).lean();
    expect(logs.length).toBe(4);
    expect(JSON.stringify(logs)).not.toContain(valid.password);
  });

  it('refuses bad values', async () => {
    const admin = await createUser('admin');
    const auth = bearer((await loginAs(admin.email!)).token);
    const put = (body: Record<string, unknown>) =>
      api().put('/api/v1/admin/mail').set(auth).send(body);
    expect((await put({ ...valid, port: 6379 })).status).toBe(400); // not a mail port
    expect((await put({ ...valid, host: 'smtp.example.tn/x' })).status).toBe(400);
    expect((await put({ ...valid, host: 'a b' })).status).toBe(400);
    expect((await put({ ...valid, fromName: 'Evil\r\nBcc: x@y.z' })).status).toBe(400);
    expect((await put({ ...valid, fromAddress: 'nope' })).status).toBe(400);
    expect((await put({ ...valid, security: 'ssl' })).status).toBe(400);
    expect((await put({ ...valid, extra: 1 })).status).toBe(400);
  });
});
