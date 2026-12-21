import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentSchoolYear } from '@kc/shared';
import { AssignmentModel } from '../src/models/assignment.model.js';
import { remindDeadlines } from '../src/services/notifications.service.js';
import { api, createSchool, createUser, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

type Auth = Record<string, string>;
const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });

async function signIn(identifier: string, password?: string) {
  return bearer((await loginAs(identifier, password)).token);
}

async function setup() {
  const school = await createSchool();
  const other = await createSchool();
  const director = await createUser('director', { directorProfile: { school: school._id } });
  const otherDirector = await createUser('director', { directorProfile: { school: other._id } });
  const profile = (s: unknown) => ({
    school: s,
    subjects: ['mathematics'],
    applicationStatus: 'decided',
  });
  const teacher = await createUser('teacher', {
    firstName: 'Salma',
    lastName: 'Amri',
    teacherProfile: profile(school._id),
  });
  const otherTeacher = await createUser('teacher', { teacherProfile: profile(other._id) });
  const t = await signIn(teacher.email!);
  const cls = (
    await api()
      .post('/api/v1/classes')
      .set(t)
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
    .set(t)
    .send({
      students: [
        { firstName: 'Aya', lastName: 'Ben' },
        { firstName: 'Omar', lastName: 'Zid' },
      ],
    });
  const students = await Promise.all(
    (
      added.body.students as { id: string; username: string; password: string; parentKey: string }[]
    ).map(async (s) => ({ ...s, auth: await signIn(s.username, s.password) })),
  );
  const parentUser = await createUser('parent');
  const parent = await signIn(parentUser.email!);
  await api().post('/api/v1/children/link').set(parent).send({ key: students[0]!.parentKey });
  return {
    school,
    other,
    teacher,
    otherTeacher,
    t,
    cls,
    students,
    parent,
    d: await signIn(director.email!),
    od: await signIn(otherDirector.email!),
  };
}

async function quiz(auth: Auth, classId: string, subject: string, extra: object = {}) {
  const id = (
    await api()
      .post('/api/v1/assignments')
      .set(auth)
      .send({ title: `Quiz ${subject}`, kind: 'exercise', subject, grade: 4, classes: [classId] })
  ).body.assignment.id as string;
  await api()
    .put(`/api/v1/assignments/${id}/questions`)
    .set(auth)
    .send({ questions: [{ id: 'q1', type: 'truefalse', points: 1, correct: true }] })
    .expect(200);
  await api()
    .patch(`/api/v1/assignments/${id}`)
    .set(auth)
    .send({ status: 'published', ...extra })
    .expect(200);
  return id;
}

async function answer(auth: Auth, id: string, right: boolean) {
  const a = (await api().post(`/api/v1/assignments/${id}/attempts`).set(auth)).body.attempt;
  await api()
    .post(`/api/v1/assignments/${id}/attempts/${a.id}/submit`)
    .set(auth)
    .send({ answers: { q1: { type: 'truefalse', value: right } } })
    .expect(200);
}

const notes = async (auth: Auth, type: string) =>
  (
    (await api().get('/api/v1/notifications').set(auth)).body.items as {
      type: string;
      params: Record<string, unknown>;
    }[]
  ).filter((n) => n.type === type);

describe('school dashboard', () => {
  it("gives a director their own school's numbers, and admins any school they name", async () => {
    const { school, other, t, cls, students, d, od } = await setup();
    const maths = await quiz(t, cls.id, 'mathematics');
    await quiz(t, cls.id, 'arabic');
    await answer(students[0]!.auth, maths, true);
    await answer(students[1]!.auth, maths, false);

    const res = await api().get('/api/v1/school/stats').set(d);
    expect(res.status).toBe(200);
    expect(res.body.school.id).toBe(String(school._id));
    expect(res.body.totals).toMatchObject({
      teachers: 1,
      classes: 1,
      students: 2,
      assignments: 2,
      // Two of four expected hand-ins; marks 100 and 0.
      completion: 50,
      average: 50,
      marks: 2,
    });
    expect(res.body.byGrade).toEqual([{ grade: 4, average: 50, completion: 50, marks: 2 }]);
    const bySubject = Object.fromEntries(
      (res.body.bySubject as { subject: string; completion: number }[]).map((s) => [
        s.subject,
        s.completion,
      ]),
    );
    expect(bySubject).toEqual({ arabic: 0, mathematics: 100 });
    expect(res.body.teachers).toHaveLength(1);
    expect(res.body.teachers[0]).toMatchObject({
      firstName: 'Salma',
      classes: 1,
      students: 2,
      assignments: 2,
    });

    // A director cannot look at another school, whatever they send.
    const theirs = await api()
      .get(`/api/v1/school/stats?schoolId=${String(school._id)}`)
      .set(od);
    expect(theirs.body.school.id).toBe(String(other._id));
    expect(theirs.body.totals.students).toBe(0);

    // Teachers, pupils and parents have no access.
    expect((await api().get('/api/v1/school/stats').set(t)).status).toBe(403);
    expect((await api().get('/api/v1/school/stats').set(students[0]!.auth)).status).toBe(403);

    const admin = await createUser('admin');
    const a = await signIn(admin.email!);
    expect((await api().get('/api/v1/school/stats').set(a)).status).toBe(400);
    const forAdmin = await api()
      .get(`/api/v1/school/stats?schoolId=${String(school._id)}`)
      .set(a);
    expect(forAdmin.body.totals.students).toBe(2);
  });

  it('lets a director remove a teacher who left, and take them back', async () => {
    const { teacher, otherTeacher, d } = await setup();
    const remove = (id: unknown, body: object) =>
      api()
        .post(`/api/v1/teachers/${String(id)}/status`)
        .set(d)
        .send(body);

    expect((await remove(teacher._id, { status: 'suspended' })).status).toBe(400);
    expect((await remove(otherTeacher._id, { status: 'suspended', reason: 'Left' })).status).toBe(
      404,
    );
    const res = await remove(teacher._id, { status: 'suspended', reason: 'Moved to Sfax' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ status: 'suspended', removedReason: 'Moved to Sfax' });
    await expect(loginAs(teacher.email!)).rejects.toThrow(/403/);
    expect((await remove(teacher._id, { status: 'suspended', reason: 'Again' })).status).toBe(409);

    const back = await remove(teacher._id, { status: 'active' });
    expect(back.body.user.status).toBe('active');
    expect(back.body.user.removedReason).toBeUndefined();
    await loginAs(teacher.email!);
  });

  it('sends a school-wide announcement to teachers, pupils and parents of that school only', async () => {
    const { otherTeacher, t, students, parent, d } = await setup();
    const res = await api()
      .post('/api/v1/announcements/school')
      .set(d)
      .send({ title: 'Sports day', body: 'Friday, bring trainers.', parents: true });
    expect(res.status).toBe(201);
    expect(res.body.announcement).toMatchObject({ schoolWide: true, classes: [] });

    for (const who of [t, students[0]!.auth, students[1]!.auth, parent]) {
      expect(await notes(who, 'announcement')).toHaveLength(1);
      const feed = await api().get('/api/v1/announcements').set(who);
      expect(feed.body.items.map((a: { title: string }) => a.title)).toContain('Sports day');
    }
    const outsider = await signIn(otherTeacher.email!);
    expect((await api().get('/api/v1/announcements').set(outsider)).body.items).toHaveLength(0);
    expect(await notes(outsider, 'announcement')).toHaveLength(0);

    // Teachers cannot write to the whole school.
    const denied = await api()
      .post('/api/v1/announcements/school')
      .set(t)
      .send({ title: 'Hello', body: 'x' });
    expect(denied.status).toBe(403);
  });
});

describe('deadline reminders', () => {
  it('reminds pupils and parents of work not handed in, once before and once after', async () => {
    const { t, cls, students, parent } = await setup();
    const [aya, omar] = students;
    const now = Date.now();
    const id = await quiz(t, cls.id, 'mathematics', {
      dueAt: new Date(now + 3 * 86_400_000).toISOString(),
    });
    // Published two days ago, due in 20 hours.
    await AssignmentModel.updateOne(
      { _id: id },
      {
        $set: {
          publishedAt: new Date(now - 2 * 86_400_000),
          dueAt: new Date(now + 20 * 3_600_000),
        },
      },
    );
    await answer(omar!.auth, id, true);

    await remindDeadlines();
    await remindDeadlines();
    expect(await notes(aya!.auth, 'assignment_due_soon')).toHaveLength(1);
    expect(await notes(omar!.auth, 'assignment_due_soon')).toHaveLength(0);
    const forParent = await notes(parent, 'assignment_due_soon');
    expect(forParent).toHaveLength(1);
    expect(forParent[0]!.params).toMatchObject({ childName: 'Aya', title: 'Quiz mathematics' });

    await remindDeadlines(new Date(now + 21 * 3_600_000));
    await remindDeadlines(new Date(now + 22 * 3_600_000));
    expect(await notes(aya!.auth, 'assignment_missed')).toHaveLength(1);
    expect(await notes(omar!.auth, 'assignment_missed')).toHaveLength(0);
    expect(await notes(parent, 'assignment_missed')).toHaveLength(1);
  });

  it('stays quiet for work set less than a day before it is due, and for old deadlines', async () => {
    const { t, cls, students } = await setup();
    const now = Date.now();
    await quiz(t, cls.id, 'mathematics', { dueAt: new Date(now + 5 * 3_600_000).toISOString() });
    const old = await quiz(t, cls.id, 'arabic');
    await AssignmentModel.updateOne(
      { _id: old },
      { $set: { dueAt: new Date(now - 5 * 86_400_000) } },
    );
    await remindDeadlines();
    expect(await notes(students[0]!.auth, 'assignment_due_soon')).toHaveLength(0);
    expect(await notes(students[0]!.auth, 'assignment_missed')).toHaveLength(0);
  });
});

describe('pupil progress', () => {
  it('shows marks, work, courses and attendance to the people who follow the pupil', async () => {
    const { t, cls, students, parent, d, od, otherTeacher } = await setup();
    const [aya, omar] = students;
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const a1 = await quiz(t, cls.id, 'mathematics');
    await quiz(t, cls.id, 'arabic');
    await AssignmentModel.updateOne(
      { _id: a1 },
      { $set: { dueAt: new Date(Date.now() + 86_400_000) } },
    );
    await answer(aya!.auth, a1, true);
    const missedId = await quiz(t, cls.id, 'french');
    await AssignmentModel.updateOne({ _id: missedId }, { $set: { dueAt: new Date(past) } });
    await api()
      .put(`/api/v1/classes/${cls.id}/attendance`)
      .set(t)
      .send({
        date: new Date().toISOString().slice(0, 10),
        records: [
          { student: aya!.id, status: 'late' },
          { student: omar!.id, status: 'present' },
        ],
      });

    const res = await api().get(`/api/v1/progress/${aya!.id}?scale=20`).set(parent);
    expect(res.status).toBe(200);
    expect(res.body.student.firstName).toBe('Aya');
    expect(res.body.average).toBe(20);
    expect(res.body.bySubject).toEqual({ mathematics: 20 });
    expect(res.body.work).toEqual({ done: 1, toDo: 1, missed: 1, total: 3 });
    expect(res.body.trend).toHaveLength(1);
    expect(res.body.recentMarks[0]).toMatchObject({ title: 'Quiz mathematics', score: 20 });
    expect(res.body.attendance).toMatchObject({ late: 1, absent: 0, present: 0 });

    // Who may look.
    for (const who of [aya!.auth, t, d]) {
      expect((await api().get(`/api/v1/progress/${aya!.id}`).set(who)).status).toBe(200);
    }
    const outsider = await signIn(otherTeacher.email!);
    for (const who of [omar!.auth, od, outsider]) {
      expect((await api().get(`/api/v1/progress/${aya!.id}`).set(who)).status).toBe(404);
    }
  });
});
