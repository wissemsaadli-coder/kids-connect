import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentSchoolYear } from '@kc/shared';
import { testOutbox } from '../src/mail/mailer.js';
import { AuditLogModel } from '../src/models/auditLog.model.js';
import { NotificationModel } from '../src/models/notification.model.js';
import { clearSettingsCache } from '../src/services/settings.service.js';
import { SettingModel } from '../src/models/setting.model.js';
import { api, createSchool, createUser, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

type Auth = Record<string, string>;
const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });

async function teacherIn(school: { _id: unknown }, firstName: string) {
  const u = await createUser('teacher', {
    firstName,
    lastName: 'T',
    teacherProfile: { school: school._id, subjects: ['mathematics'], applicationStatus: 'decided' },
  });
  return { user: u, auth: bearer((await loginAs(u.email!)).token) };
}

async function setup() {
  const school = await createSchool();
  const t = await teacherIn(school, 'Salma');
  const other = await teacherIn(school, 'Karim');
  const cls = (
    await api()
      .post('/api/v1/classes')
      .set(t.auth)
      .send({
        name: '4A',
        grade: 4,
        subjects: ['mathematics'],
        schoolYear: currentSchoolYear(),
        visibility: 'private',
        joinMode: 'request',
      })
  ).body.class as { id: string };
  const added = await api()
    .post(`/api/v1/classes/${cls.id}/students`)
    .set(t.auth)
    .send({
      students: [
        { firstName: 'Aya', lastName: 'Ben' },
        { firstName: 'Omar', lastName: 'Zid' },
      ],
    });
  const [aya, omar] = added.body.students as {
    id: string;
    username: string;
    password: string;
    parentKey: string;
  }[];
  const p = await createUser('parent', { firstName: 'Mona', lastName: 'Ben' });
  const parent = { user: p, auth: bearer((await loginAs(p.email!)).token) };
  await api().post('/api/v1/children/link').set(parent.auth).send({ key: aya!.parentKey });
  return { t, other, cls, aya: aya!, omar: omar!, parent };
}

describe('parent–teacher messages', () => {
  it('lets a linked parent and the child’s teacher talk, and nobody else', async () => {
    const { t, other, aya, omar, parent } = await setup();

    // Contacts: the parent sees the teacher of their child; the teacher sees the parent.
    const pc = await api().get('/api/v1/messages/contacts').set(parent.auth);
    expect(pc.body.items).toHaveLength(1);
    expect(pc.body.items[0]).toMatchObject({
      user: { firstName: 'Salma', role: 'teacher' },
      student: { firstName: 'Aya' },
      classes: ['4A'],
    });
    const tc = await api().get('/api/v1/messages/contacts').set(t.auth);
    expect(tc.body.items.map((c: { user: { firstName: string } }) => c.user.firstName)).toEqual([
      'Mona',
    ]);
    expect((await api().get('/api/v1/messages/contacts').set(other.auth)).body.items).toEqual([]);

    // Not allowed: a teacher who does not teach the child, a child that is not theirs, students.
    const start = (auth: Auth, body: Record<string, string>) =>
      api().post('/api/v1/messages/conversations').set(auth).send(body);
    expect(
      (await start(parent.auth, { student: aya.id, with: String(other.user._id) })).status,
    ).toBe(404);
    expect((await start(parent.auth, { student: omar.id, with: String(t.user._id) })).status).toBe(
      404,
    );
    expect(
      (await start(other.auth, { student: aya.id, with: String(parent.user._id) })).status,
    ).toBe(404);
    const kid = bearer((await loginAs(aya.username, aya.password)).token);
    expect((await api().get('/api/v1/messages/conversations').set(kid)).status).toBe(403);

    // Start, then starting again finds the same conversation.
    const first = await start(parent.auth, { student: aya.id, with: String(t.user._id) });
    expect(first.status).toBe(201);
    const convId = first.body.conversation.id as string;
    const again = await start(t.auth, { student: aya.id, with: String(parent.user._id) });
    expect(again.status).toBe(200);
    expect(again.body.conversation.id).toBe(convId);

    // Send: the teacher gets one notice and one e-mail for a batch of unread messages.
    const send = (auth: Auth, body: string) =>
      api().post(`/api/v1/messages/conversations/${convId}/messages`).set(auth).send({ body });
    expect((await send(parent.auth, 'Hello, Aya was ill yesterday.')).status).toBe(201);
    expect((await send(parent.auth, 'She is better today.')).status).toBe(201);
    expect((await send(parent.auth, '   ')).status).toBe(400);
    expect((await send(parent.auth, 'x'.repeat(2001))).status).toBe(400);
    const notes = await NotificationModel.find({ user: t.user._id, type: 'message' }).lean();
    expect(notes).toHaveLength(1);
    expect(notes[0]!.params).toEqual({ senderName: 'Mona Ben', childName: 'Aya' });
    const mails = testOutbox.filter((m) => m.to === t.user.email && m.kind === 'notification');
    expect(mails).toHaveLength(1);
    // The message text never goes into e-mails or the audit log.
    expect(mails[0]!.text).not.toContain('ill yesterday');
    const logs = await AuditLogModel.find({}).lean();
    expect(JSON.stringify(logs)).not.toContain('ill yesterday');

    const list = await api().get('/api/v1/messages/conversations').set(t.auth);
    expect(list.body.unread).toBe(2);
    expect(list.body.items[0]).toMatchObject({
      other: { firstName: 'Mona', role: 'parent' },
      lastMessage: { body: 'She is better today.', mine: false },
      canWrite: true,
    });

    // Outsiders cannot read it.
    for (const auth of [other.auth])
      expect(
        (await api().get(`/api/v1/messages/conversations/${convId}/messages`).set(auth)).status,
      ).toBe(404);

    const thread = await api().get(`/api/v1/messages/conversations/${convId}/messages`).set(t.auth);
    expect(thread.body.items.map((m: { body: string }) => m.body)).toEqual([
      'She is better today.',
      'Hello, Aya was ill yesterday.',
    ]);
    expect(thread.body.items[0].mine).toBe(false);

    // Reading clears the count and the notice; a reply notifies the parent.
    await api().post(`/api/v1/messages/conversations/${convId}/read`).set(t.auth).expect(204);
    expect((await api().get('/api/v1/messages/conversations').set(t.auth)).body.unread).toBe(0);
    expect(
      await NotificationModel.countDocuments({ user: t.user._id, readAt: { $exists: false } }),
    ).toBe(0);
    await send(t.auth, 'Thank you, noted.');
    expect(await NotificationModel.countDocuments({ user: parent.user._id, type: 'message' })).toBe(
      1,
    );

    // Once the parent unlinks the child, the conversation is read-only.
    await api().delete(`/api/v1/children/${aya.id}`).set(parent.auth);
    const closed = await api().get('/api/v1/messages/conversations').set(t.auth);
    expect(closed.body.items[0].canWrite).toBe(false);
    expect((await send(t.auth, 'Hello?')).status).toBe(409);
  });

  it('can be turned off by an admin', async () => {
    const { t } = await setup();
    await SettingModel.create({ key: 'messagingEnabled', value: false });
    clearSettingsCache();
    expect((await api().get('/api/v1/messages/conversations').set(t.auth)).status).toBe(403);
    await SettingModel.deleteOne({ key: 'messagingEnabled' });
    clearSettingsCache();
    expect((await api().get('/api/v1/messages/conversations').set(t.auth)).status).toBe(200);
  });
});
