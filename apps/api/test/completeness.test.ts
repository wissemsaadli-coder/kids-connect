import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { currentSchoolYear } from '@kc/shared';
import { AssignmentModel } from '../src/models/assignment.model.js';
import { ClassModel } from '../src/models/class.model.js';
import { CourseModel } from '../src/models/course.model.js';
import { HomeModel } from '../src/models/home.model.js';
import { SettingModel } from '../src/models/setting.model.js';
import { UserModel } from '../src/models/user.model.js';
import { clearSettingsCache } from '../src/services/settings.service.js';
import { api, createSchool, createUser, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

type Auth = Record<string, string>;
const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });
const signIn = async (id: string, pw?: string) => bearer((await loginAs(id, pw)).token);

const teacherProfile = (school: unknown) => ({
  school,
  subjects: ['mathematics'],
  grades: [4],
  applicationStatus: 'decided',
});

async function makeClass(auth: Auth, name: string, subjects = ['mathematics']) {
  const res = await api().post('/api/v1/classes').set(auth).send({
    name,
    grade: 4,
    subjects,
    schoolYear: currentSchoolYear(),
    visibility: 'private',
    joinMode: 'request',
  });
  return res;
}

async function setup() {
  const school = await createSchool();
  const other = await createSchool();
  const director = await createUser('director', { directorProfile: { school: school._id } });
  const leaving = await createUser('teacher', {
    firstName: 'Hela',
    lastName: 'Trabelsi',
    teacherProfile: teacherProfile(school._id),
  });
  const colleague = await createUser('teacher', { teacherProfile: teacherProfile(school._id) });
  const elsewhere = await createUser('teacher', { teacherProfile: teacherProfile(other._id) });
  const pending = await createUser('teacher', {
    status: 'pending',
    teacherProfile: { ...teacherProfile(school._id), applicationStatus: 'submitted' },
  });
  const t = await signIn(leaving.email!);
  const c = await signIn(colleague.email!);
  const a = (await makeClass(t, '4A')).body.class as { id: string };
  const b = (await makeClass(t, '4B')).body.class as { id: string };
  const pupils = (
    await api()
      .post(`/api/v1/classes/${a.id}/students`)
      .set(t)
      .send({ students: [{ firstName: 'Aya', lastName: 'Ben' }] })
  ).body.students as { id: string; username: string; password: string }[];
  const course = async (classes: string[], title: string) =>
    (
      await api()
        .post('/api/v1/courses')
        .set(t)
        .send({ title, subject: 'mathematics', grade: 4, classes })
    ).body.course.id as string;
  const assignment = async (body: object) =>
    (
      await api()
        .post('/api/v1/assignments')
        .set(t)
        .send({ title: 'Quiz', kind: 'exercise', subject: 'mathematics', grade: 4, ...body })
    ).body.assignment.id as string;
  return {
    school,
    other,
    director,
    leaving,
    colleague,
    elsewhere,
    pending,
    t,
    c,
    a,
    b,
    pupils,
    course,
    assignment,
    d: await signIn(director.email!),
  };
}

describe('handing classes over', () => {
  it('moves one class with the work used only by it', async () => {
    const s = await setup();
    const onlyA = await s.course([s.a.id], 'Fractions');
    const shared = await s.course([s.a.id, s.b.id], 'Shared');
    const quizA = await s.assignment({ classes: [s.a.id] });
    const forAya = await s.assignment({ students: [s.pupils[0]!.id] });
    const quizB = await s.assignment({ classes: [s.b.id] });

    // The teacher sees who can take the class: colleagues of the school only.
    const options = await api().get(`/api/v1/classes/${s.a.id}/colleagues`).set(s.t);
    expect(options.body.teachers).toEqual([
      { id: String(s.colleague._id), name: expect.any(String) },
    ]);

    const res = await api()
      .post(`/api/v1/classes/${s.a.id}/transfer`)
      .set(s.t)
      .send({ teacherId: String(s.colleague._id) });
    expect(res.status).toBe(200);
    expect(res.body.moved).toEqual({ classes: 1, courses: 1, assignments: 2, homes: 0 });

    const owner = async (m: typeof CourseModel | typeof AssignmentModel, id: string) =>
      String((await (m as typeof CourseModel).findById(id).lean())!.teacher);
    expect(String((await ClassModel.findById(s.a.id).lean())!.teacher)).toBe(
      String(s.colleague._id),
    );
    expect(await owner(CourseModel, onlyA)).toBe(String(s.colleague._id));
    expect(await owner(CourseModel, shared)).toBe(String(s.leaving._id));
    expect(await owner(AssignmentModel, quizA)).toBe(String(s.colleague._id));
    expect(await owner(AssignmentModel, forAya)).toBe(String(s.colleague._id));
    expect(await owner(AssignmentModel, quizB)).toBe(String(s.leaving._id));

    // The new teacher is told and now runs the class; the old one lost it.
    const notes = (await api().get('/api/v1/notifications').set(s.c)).body.items as {
      type: string;
      params: { title: string; teacherName: string };
    }[];
    expect(notes[0]).toMatchObject({
      type: 'classes_received',
      params: { title: '4A', teacherName: 'Hela Trabelsi' },
    });
    expect((await api().get(`/api/v1/classes/${s.a.id}/students`).set(s.c)).status).toBe(200);
    expect((await api().get(`/api/v1/classes/${s.a.id}/students`).set(s.t)).status).toBe(404);
  });

  it('refuses teachers of another school, pending accounts and outsiders', async () => {
    const s = await setup();
    const to = (id: unknown) => ({ teacherId: String(id) });
    const send = (auth: Auth, body: object) =>
      api().post(`/api/v1/classes/${s.a.id}/transfer`).set(auth).send(body);
    expect((await send(s.t, to(s.elsewhere._id))).status).toBe(409);
    expect((await send(s.t, to(s.pending._id))).status).toBe(409);
    expect((await send(s.t, to(s.leaving._id))).status).toBe(409);
    // A colleague cannot take a class by themselves.
    expect((await send(s.c, to(s.colleague._id))).status).toBe(404);
    const otherDirector = await createUser('director', {
      directorProfile: { school: s.other._id },
    });
    expect((await send(await signIn(otherDirector.email!), to(s.colleague._id))).status).toBe(404);
  });

  it('lets the director hand over everything of a leaving teacher, then delete the account', async () => {
    const s = await setup();
    await s.course([s.a.id, s.b.id], 'Shared course');
    await s.course([s.a.id], 'Fractions');
    await s.assignment({ classes: [s.b.id] });
    const home = await api()
      .post('/api/v1/homes')
      .set(s.t)
      .send({ name: 'Wall', classes: [s.a.id, s.b.id] });
    expect(home.status).toBe(201);
    await api().post(`/api/v1/classes/${s.b.id}/archive`).set(s.t).send({ archived: true });

    // The director removes the teacher, then hands the classes over.
    await api()
      .post(`/api/v1/teachers/${s.leaving._id}/status`)
      .set(s.d)
      .send({ status: 'suspended', reason: 'Moved to another school' })
      .expect(200);
    const res = await api()
      .post(`/api/v1/teachers/${s.leaving._id}/handover`)
      .set(s.d)
      .send({ teacherId: String(s.colleague._id) });
    expect(res.status).toBe(200);
    expect(res.body.moved).toEqual({ classes: 2, courses: 2, assignments: 1, homes: 1 });
    expect(await ClassModel.countDocuments({ teacher: s.leaving._id })).toBe(0);
    expect(await HomeModel.countDocuments({ teacher: s.colleague._id })).toBe(1);

    const admin = await createUser('admin');
    const a = await signIn(admin.email!);
    expect((await api().delete(`/api/v1/admin/users/${s.leaving._id}`).set(a)).status).toBe(204);

    // Another school's director cannot do it.
    const od = await createUser('director', { directorProfile: { school: s.other._id } });
    expect(
      (
        await api()
          .post(`/api/v1/teachers/${s.colleague._id}/handover`)
          .set(await signIn(od.email!))
          .send({ teacherId: String(s.elsewhere._id) })
      ).status,
    ).toBe(404);
  });
});

describe('subjects', () => {
  it('lets an admin add a subject that teachers can then use', async () => {
    const s = await setup();
    const admin = await signIn((await createUser('admin')).email!);
    const created = await api()
      .post('/api/v1/admin/subjects')
      .set(admin)
      .send({
        name: { ar: 'الإعلامية', fr: 'Informatique', en: 'Computer science' },
        grades: [5, 6],
      });
    expect(created.status).toBe(201);
    expect(created.body.subject.code).toBe('computer_science');
    const again = await api()
      .post('/api/v1/admin/subjects')
      .set(admin)
      .send({ name: { ar: 'إعلامية', fr: 'Info', en: 'Computer science' }, grades: [6] });
    expect(again.body.subject.code).toBe('computer_science_2');

    const ref = await api().get('/api/v1/reference');
    expect(ref.body.subjects.map((x: { code: string }) => x.code)).toContain('computer_science');
    expect((await makeClass(s.t, '5 info', ['computer_science'])).status).toBe(201);
    expect((await makeClass(s.t, 'nope', ['astrology'])).status).toBe(400);

    // A hidden subject stays readable but cannot be used for new work.
    await api()
      .patch('/api/v1/admin/subjects/computer_science')
      .set(admin)
      .send({ active: false })
      .expect(200);
    const hidden = (await api().get('/api/v1/reference')).body.subjects.find(
      (x: { code: string }) => x.code === 'computer_science',
    );
    expect(hidden).toMatchObject({ active: false, name: { fr: 'Informatique' } });
    expect((await makeClass(s.t, '6 info', ['computer_science'])).status).toBe(400);
    expect((await api().post('/api/v1/admin/subjects').set(s.t).send({})).status).toBe(403);
  });
});

describe('profiles and school', () => {
  it('lets teachers keep what they teach up to date', async () => {
    const s = await setup();
    const res = await api()
      .patch('/api/v1/auth/me')
      .set(s.t)
      .send({ subjects: ['arabic', 'mathematics'], grades: [3, 4], yearsOfExperience: 12 });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      subjects: ['arabic', 'mathematics'],
      grades: [3, 4],
      yearsOfExperience: 12,
    });
    const profile = await api().get(`/api/v1/profiles/teachers/${s.leaving._id}`).set(s.c);
    expect(profile.body.teacher).toMatchObject({ yearsOfExperience: 12, verified: true });
    expect(
      (
        await api()
          .patch('/api/v1/auth/me')
          .set(s.t)
          .send({ subjects: ['astrology'] })
      ).status,
    ).toBe(400);
    expect(
      (await api().patch('/api/v1/auth/me').set(s.d).send({ yearsOfExperience: 3 })).status,
    ).toBe(400);
  });

  it('lets the director keep the school profile and logo up to date, but not its identity', async () => {
    const s = await setup();
    const res = await api()
      .patch('/api/v1/school')
      .set(s.d)
      .send({ regionalDirectorate: 'Sfax 1', phone: '74123456', address: 'Rue de la République' });
    expect(res.status).toBe(200);
    expect(res.body.school).toMatchObject({ regionalDirectorate: 'Sfax 1', phone: '74123456' });
    expect((await api().patch('/api/v1/school').set(s.d).send({ name: 'Mine now' })).status).toBe(
      400,
    );
    expect(
      (await api().patch('/api/v1/school').set(s.t).send({ regionalDirectorate: 'x y' })).status,
    ).toBe(403);

    const png = await sharp({
      create: {
        width: 300,
        height: 120,
        channels: 4,
        background: { r: 0, g: 90, b: 200, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    const logo = await api().put('/api/v1/school/logo').set(s.d).attach('file', png, 'logo.png');
    expect(logo.status).toBe(200);
    expect(logo.body.school.logoUrl).toMatch(/^\/api\/v1\/media\//);
    const file = await api().get(logo.body.school.logoUrl);
    expect(file.headers['content-type']).toBe('image/webp');
    const meta = await sharp(file.body as Buffer).metadata();
    expect([meta.width, meta.height, meta.hasAlpha]).toEqual([256, 256, true]);
    const gone = await api().delete('/api/v1/school/logo').set(s.d);
    expect(gone.body.school.logoUrl).toBeUndefined();
  });
});

describe('admin settings take effect', () => {
  it('uses the default scale, the upload limit and the Home approval switch', async () => {
    const s = await setup();
    await SettingModel.create([
      { key: 'defaultMaxScore', value: 10 },
      { key: 'uploadMaxMb', value: 1 },
      { key: 'homePostsRequireApproval', value: false },
    ]);
    clearSettingsCache();
    try {
      const id = await s.assignment({ classes: [s.a.id] });
      expect((await AssignmentModel.findById(id).lean())!.maxScore).toBe(10);

      const course = await s.course([s.a.id], 'Big file');
      const big = Buffer.concat([
        await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
          .png()
          .toBuffer(),
        Buffer.alloc(1.5 * 1024 * 1024),
      ]);
      const up = await api()
        .post(`/api/v1/courses/${course}/media`)
        .set(s.t)
        .attach('file', big, 'big.png');
      expect(up.status).toBe(413);

      const home = (
        await api()
          .post('/api/v1/homes')
          .set(s.t)
          .send({ name: 'Wall', classes: [s.a.id] })
      ).body.home.id as string;
      const pupil = s.pupils[0]!;
      const post = await api()
        .post(`/api/v1/homes/${home}/posts`)
        .set(await signIn(pupil.username, pupil.password))
        .send({ text: 'Hello class' });
      expect(post.status).toBe(201);
      expect(post.body.post.status).toBe('approved');
    } finally {
      await SettingModel.deleteMany({
        key: { $in: ['defaultMaxScore', 'uploadMaxMb', 'homePostsRequireApproval'] },
      });
      clearSettingsCache();
    }
  });
});

describe('closing accounts and finding content', () => {
  it('lets a parent close their own account with their password', async () => {
    const parent = await createUser('parent');
    const auth = await signIn(parent.email!);
    expect(
      (await api().post('/api/v1/auth/me/delete').set(auth).send({ password: 'wrong' })).status,
    ).toBe(401);
    expect(
      (await api().post('/api/v1/auth/me/delete').set(auth).send({ password: 'Correct-Horse-42' }))
        .status,
    ).toBe(204);
    expect((await UserModel.findById(parent._id).lean())!.status).toBe('deleted');
    expect(
      (
        await api()
          .post('/api/v1/auth/login')
          .send({ identifier: parent.email, password: 'Correct-Horse-42' })
      ).status,
    ).toBe(401);
    const teacher = await createUser('teacher', {
      teacherProfile: teacherProfile((await createSchool())._id),
    });
    expect(
      (
        await api()
          .post('/api/v1/auth/me/delete')
          .set(await signIn(teacher.email!))
          .send({ password: 'Correct-Horse-42' })
      ).status,
    ).toBe(403);
  });

  it('lists classes in the admin content screen', async () => {
    const s = await setup();
    const admin = await signIn((await createUser('admin')).email!);
    const res = await api().get('/api/v1/admin/content?type=class&q=4a').set(admin);
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({ id: s.a.id, title: '4A', status: 'active' });
  });
});
