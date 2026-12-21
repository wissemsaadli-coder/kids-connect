import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentSchoolYear } from '@kc/shared';
import { ClassMemberModel } from '../src/models/class.model.js';
import { ParentLinkModel } from '../src/models/parentLink.model.js';
import { UserModel } from '../src/models/user.model.js';
import {
  api,
  createSchool,
  createUser,
  lastEmail,
  loginAs,
  setupDb,
  teardownDb,
} from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

type Auth = Record<string, string>;
const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });
const signIn = async (id: string, pw?: string) => bearer((await loginAs(id, pw)).token);

async function admin() {
  const a = await createUser('admin');
  return { user: a, auth: await signIn(a.email!) };
}

async function teacherWithPupil() {
  const school = await createSchool();
  const teacher = await createUser('teacher', {
    teacherProfile: { school: school._id, subjects: ['arabic'], applicationStatus: 'decided' },
  });
  const t = await signIn(teacher.email!);
  const cls = (
    await api()
      .post('/api/v1/classes')
      .set(t)
      .send({
        name: '3B',
        grade: 3,
        subjects: ['arabic'],
        schoolYear: currentSchoolYear(),
        visibility: 'private',
        joinMode: 'request',
      })
  ).body.class as { id: string };
  const added = await api()
    .post(`/api/v1/classes/${cls.id}/students`)
    .set(t)
    .send({ students: [{ firstName: 'Aya', lastName: 'Ben' }] });
  const pupil = added.body.students[0] as {
    id: string;
    username: string;
    password: string;
    parentKey: string;
  };
  return { school, teacher, t, cls, pupil };
}

describe('admin: people', () => {
  it('corrects names and e-mail, and ends sessions when the e-mail changes', async () => {
    const a = await admin();
    const parent = await createUser('parent');
    const p = await signIn(parent.email!);
    const res = await api()
      .patch(`/api/v1/admin/users/${String(parent._id)}`)
      .set(a.auth)
      .send({ firstName: 'Amel', email: 'amel.new@example.tn' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ firstName: 'Amel', email: 'amel.new@example.tn' });
    expect((await api().get('/api/v1/auth/me').set(p)).status).toBe(401);
    await signIn('amel.new@example.tn');

    const other = await createUser('parent');
    const taken = await api()
      .patch(`/api/v1/admin/users/${String(other._id)}`)
      .set(a.auth)
      .send({ email: 'amel.new@example.tn' });
    expect(taken.body.error.code).toBe('EMAIL_TAKEN');
    expect(
      (
        await api()
          .patch(`/api/v1/admin/users/${String(other._id)}`)
          .set(a.auth)
          .send({})
      ).status,
    ).toBe(400);
    // Only admins.
    expect(
      (
        await api()
          .patch(`/api/v1/admin/users/${String(other._id)}`)
          .set(p)
          .send({ firstName: 'X' })
      ).status,
    ).toBeGreaterThanOrEqual(401);
  });

  it('sends adults a reset link and gives pupils a new password', async () => {
    const a = await admin();
    const { pupil } = await teacherWithPupil();
    const parent = await createUser('parent', { lockedUntil: new Date(Date.now() + 3_600_000) });

    const sent = await api()
      .post(`/api/v1/admin/users/${String(parent._id)}/password-reset`)
      .set(a.auth);
    expect(sent.body.sentTo).toBe(parent.email);
    const token = lastEmail(parent.email!, 'reset_password').token;
    expect(
      (
        await api()
          .post('/api/v1/auth/reset-password')
          .send({ token, password: 'New-Pass-Tunis-1' })
      ).status,
    ).toBe(200);
    await signIn(parent.email!, 'New-Pass-Tunis-1');

    const reset = await api().post(`/api/v1/admin/users/${pupil.id}/password-reset`).set(a.auth);
    expect(reset.body.password).toEqual(expect.any(String));
    await expect(loginAs(pupil.username, pupil.password)).rejects.toThrow();
    await signIn(pupil.username, reset.body.password);
  });

  it("erases a person's data but keeps an empty record", async () => {
    const a = await admin();
    const { teacher, pupil } = await teacherWithPupil();
    const parent = await createUser('parent');
    const p = await signIn(parent.email!);
    await api().post('/api/v1/children/link').set(p).send({ key: pupil.parentKey });

    expect(
      (
        await api()
          .delete(`/api/v1/admin/users/${String(a.user._id)}`)
          .set(a.auth)
      ).status,
    ).toBe(403);
    // A teacher with live classes is handed over first.
    const busy = await api()
      .delete(`/api/v1/admin/users/${String(teacher._id)}`)
      .set(a.auth);
    expect(busy.status).toBe(409);

    expect((await api().delete(`/api/v1/admin/users/${pupil.id}`).set(a.auth)).status).toBe(204);
    const gone = await UserModel.findById(pupil.id).lean();
    expect(gone).toMatchObject({ status: 'deleted', firstName: 'Deleted' });
    expect(gone?.username).toBeUndefined();
    expect(await ParentLinkModel.countDocuments({ student: pupil.id })).toBe(0);
    expect(await ClassMemberModel.countDocuments({ student: pupil.id })).toBe(0);
    await expect(loginAs(pupil.username, pupil.password)).rejects.toThrow();
    expect((await api().delete(`/api/v1/admin/users/${pupil.id}`).set(a.auth)).status).toBe(404);
    expect(
      (
        await api()
          .patch(`/api/v1/admin/users/${pupil.id}/status`)
          .set(a.auth)
          .send({ status: 'active' })
      ).status,
    ).toBe(404);

    expect(
      (
        await api()
          .delete(`/api/v1/admin/users/${String(parent._id)}`)
          .set(a.auth)
      ).status,
    ).toBe(204);
    expect((await api().get('/api/v1/auth/me').set(p)).status).toBe(401);
  });
});

describe('admin: subjects, audit log and content', () => {
  it('edits subject names and grade ranges, and hides a subject from forms', async () => {
    const a = await admin();
    const list = await api().get('/api/v1/admin/subjects').set(a.auth);
    expect(list.body.items.length).toBeGreaterThan(5);
    const res = await api()
      .patch('/api/v1/admin/subjects/english')
      .set(a.auth)
      .send({ grades: [3, 4, 5, 6], name: { ar: 'الإنجليزية', fr: 'Anglais', en: 'English' } });
    expect(res.body.subject).toMatchObject({ grades: [3, 4, 5, 6] });
    await api().patch('/api/v1/admin/subjects/technology').set(a.auth).send({ active: false });
    const ref = await api().get('/api/v1/reference');
    // Still listed so old classes keep its name, but marked hidden for forms.
    const tech = (ref.body.subjects as { code: string; active: boolean }[]).find(
      (s) => s.code === 'technology',
    );
    expect(tech?.active).toBe(false);
    expect(
      (await api().patch('/api/v1/admin/subjects/nope').set(a.auth).send({ active: true })).status,
    ).toBe(404);
    expect(
      (await api().patch('/api/v1/admin/subjects/english').set(a.auth).send({ code: 'x' })).status,
    ).toBe(400);
  });

  it('filters the audit log and names who did what', async () => {
    const a = await admin();
    const parent = await createUser('parent');
    await api()
      .patch(`/api/v1/admin/users/${String(parent._id)}`)
      .set(a.auth)
      .send({ lastName: 'Jebali' });
    const res = await api()
      .get(`/api/v1/admin/audit?action=user.&actor=${String(a.user._id)}`)
      .set(a.auth);
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThanOrEqual(1);
    const item = res.body.items[0];
    expect(item.action).toMatch(/^user\./);
    expect(item.actor).toMatchObject({ id: String(a.user._id), role: 'admin' });
    const byTarget = await api()
      .get(`/api/v1/admin/audit?target=${String(parent._id)}`)
      .set(a.auth);
    expect(
      byTarget.body.items.every((i: { targetId: string }) => i.targetId === String(parent._id)),
    ).toBe(true);
    expect((await api().get('/api/v1/admin/audit?action=$where').set(a.auth)).status).toBe(400);
  });

  it('finds any course or assignment and removes it', async () => {
    const a = await admin();
    const { t, cls } = await teacherWithPupil();
    const course = (
      await api()
        .post('/api/v1/courses')
        .set(t)
        .send({ title: 'Bad words', subject: 'arabic', grade: 3, classes: [cls.id] })
    ).body.course as { id: string };
    const found = await api().get('/api/v1/admin/content?type=course&q=bad').set(a.auth);
    expect(found.body.items).toHaveLength(1);
    expect(found.body.items[0]).toMatchObject({ id: course.id, title: 'Bad words' });
    expect(found.body.items[0].teacher).toContain('Test');
    expect((await api().delete(`/api/v1/courses/${course.id}`).set(a.auth)).status).toBe(204);
    const after = await api().get('/api/v1/admin/content?type=course&q=bad').set(a.auth);
    expect(after.body.items).toHaveLength(0);
    expect((await api().get('/api/v1/admin/content?type=course').set(t)).status).toBe(403);
  });
});
