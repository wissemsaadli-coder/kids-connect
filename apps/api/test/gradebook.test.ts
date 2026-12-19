import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentSchoolYear } from '@kc/shared';
import { api, createSchool, createUser, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

type Auth = Record<string, string>;
const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });
const WAV = Buffer.from('UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=', 'base64');

async function teacher() {
  const school = await createSchool();
  const t = await createUser('teacher', {
    teacherProfile: { school: school._id, subjects: ['arabic'], applicationStatus: 'decided' },
  });
  return { school, auth: bearer((await loginAs(t.email!)).token) };
}

async function setup() {
  const t = await teacher();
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
  const students = await Promise.all(
    (
      added.body.students as { id: string; username: string; password: string; parentKey: string }[]
    ).map(async (s) => ({ ...s, auth: bearer((await loginAs(s.username, s.password)).token) })),
  );
  const course = (
    await api()
      .post('/api/v1/courses')
      .set(t.auth)
      .send({ title: 'Fractions', subject: 'mathematics', grade: 4, classes: [cls.id] })
  ).body.course as { id: string };
  return { t, cls, students, course };
}

async function quiz(
  auth: Auth,
  classId: string,
  subject: string,
  maxScore: number,
  course?: string,
) {
  const id = (
    await api()
      .post('/api/v1/assignments')
      .set(auth)
      .send({
        title: `Quiz ${subject}`,
        kind: 'exercise',
        subject,
        grade: 4,
        classes: [classId],
        course,
      })
  ).body.assignment.id as string;
  await api()
    .put(`/api/v1/assignments/${id}/questions`)
    .set(auth)
    .send({
      questions: [
        { id: 'q1', type: 'truefalse', points: 1, correct: true },
        { id: 'q2', type: 'truefalse', points: 1, correct: false },
      ],
    });
  await api().patch(`/api/v1/assignments/${id}`).set(auth).send({ status: 'published', maxScore });
  return id;
}

async function answer(auth: Auth, id: string, right: number) {
  const a = (await api().post(`/api/v1/assignments/${id}/attempts`).set(auth)).body.attempt;
  const res = await api()
    .post(`/api/v1/assignments/${id}/attempts/${a.id}/submit`)
    .set(auth)
    .send({
      answers: {
        q1: { type: 'truefalse', value: right >= 1 },
        q2: { type: 'truefalse', value: right < 2 },
      },
    });
  return res.body.attempt as { id: string };
}

describe('gradebook', () => {
  it('shows class marks and averages to the teacher and director only', async () => {
    const { t, cls, students } = await setup();
    const [aya, omar] = students;
    const maths = await quiz(t.auth, cls.id, 'mathematics', 10);
    const arabic = await quiz(t.auth, cls.id, 'arabic', 20);
    await answer(aya!.auth, maths, 2); // 10/10
    await answer(aya!.auth, arabic, 1); // 10/20
    await answer(omar!.auth, maths, 1); // 5/10

    const res = await api().get(`/api/v1/gradebook/class/${cls.id}?scale=20`).set(t.auth);
    expect(res.status).toBe(200);
    expect(res.body.assignments.map((a: { id: string }) => a.id)).toEqual([maths, arabic]);
    const byName = Object.fromEntries(
      res.body.rows.map((r: { student: { firstName: string } }) => [r.student.firstName, r]),
    );
    expect(byName.Aya.cells[maths]).toMatchObject({ score: 10, max: 10, published: true });
    expect(byName.Aya.average).toBe(15); // (20 + 10) / 2
    expect(byName.Aya.bySubject).toEqual({ mathematics: 20, arabic: 10 });
    expect(byName.Omar.cells[arabic]).toBeNull();
    expect(byName.Omar.average).toBe(10);
    expect(res.body.assignments[0].average).toBe(7.5);
    expect(res.body.classAverage).toBe(12.5);
    expect((await api().get(`/api/v1/gradebook/class/${cls.id}?scale=7`).set(t.auth)).status).toBe(
      400,
    );

    const director = await createUser('director', { directorProfile: { school: t.school._id } });
    const dAuth = bearer((await loginAs(director.email!)).token);
    expect((await api().get(`/api/v1/gradebook/class/${cls.id}`).set(dAuth)).status).toBe(200);
    const other = await teacher();
    expect((await api().get(`/api/v1/gradebook/class/${cls.id}`).set(other.auth)).status).toBe(404);
    expect((await api().get(`/api/v1/gradebook/class/${cls.id}`).set(aya!.auth)).status).toBe(404);

    // Students and parents see only their own published marks.
    const mine = await api().get('/api/v1/gradebook/student?scale=10').set(aya!.auth);
    expect(mine.body.average).toBe(7.5);
    expect(mine.body.items).toHaveLength(2);
    const parent = await createUser('parent');
    const pAuth = bearer((await loginAs(parent.email!)).token);
    expect((await api().get(`/api/v1/gradebook/student?child=${omar!.id}`).set(pAuth)).status).toBe(
      404,
    );
    await api().post('/api/v1/children/link').set(pAuth).send({ key: omar!.parentKey });
    const child = await api().get(`/api/v1/gradebook/student?child=${omar!.id}`).set(pAuth);
    expect(child.body.average).toBe(10);
    expect(child.body.items.find((i: { id: string }) => i.id === arabic).cell).toBeNull();
  });

  it('keeps unpublished marks from families, adds voice comments and counts work in course progress', async () => {
    const { t, cls, students, course } = await setup();
    const [aya] = students;
    const id = await quiz(t.auth, cls.id, 'mathematics', 10, course.id);
    await api().patch(`/api/v1/assignments/${id}`).set(t.auth).send({ autoRelease: false });

    // The assignment counts in course progress (no lessons yet: 0 of 1, then 1 of 1).
    const before = await api().get(`/api/v1/courses/${course.id}`).set(t.auth);
    expect(before.body.course.assignments).toHaveLength(1);
    await api().patch(`/api/v1/courses/${course.id}`).set(t.auth).send({ status: 'published' });
    // Publishing an empty course is refused; add a lesson first.
    const ch = await api()
      .post(`/api/v1/courses/${course.id}/chapters`)
      .set(t.auth)
      .send({ title: 'C1' });
    await api()
      .post(`/api/v1/courses/${course.id}/lessons`)
      .set(t.auth)
      .send({ chapterId: ch.body.chapterId, title: 'L1' });
    await api().patch(`/api/v1/courses/${course.id}`).set(t.auth).send({ status: 'published' });
    const p0 = await api().get(`/api/v1/courses/${course.id}`).set(aya!.auth);
    expect(p0.body.course.progress).toEqual({ done: 0, total: 2 });
    expect(p0.body.course.assignments).toHaveLength(1);

    const a = await answer(aya!.auth, id, 2);
    const p1 = await api().get(`/api/v1/courses/${course.id}`).set(aya!.auth);
    expect(p1.body.course.progress).toEqual({ done: 1, total: 2 });

    // Not published yet: the teacher sees it, the student does not.
    const tb = await api().get(`/api/v1/gradebook/class/${cls.id}`).set(t.auth);
    const ayaRow = tb.body.rows.find((r: { student: { id: string } }) => r.student.id === aya!.id);
    expect(ayaRow.cells[id]).toMatchObject({ score: 10, published: false });
    expect(
      (await api().get('/api/v1/gradebook/student').set(aya!.auth)).body.average,
    ).toBeUndefined();

    // Voice comment: audio only, teacher only, replaced on re-upload.
    const notAudio = await api()
      .post(`/api/v1/assignments/${id}/attempts/${a.id}/feedback-audio`)
      .set(t.auth)
      .attach('file', Buffer.from('%PDF-1.4\n%%EOF\n'), 'x.pdf');
    expect(notAudio.status).toBe(415);
    expect(
      (
        await api()
          .post(`/api/v1/assignments/${id}/attempts/${a.id}/feedback-audio`)
          .set(aya!.auth)
          .attach('file', WAV, 'v.wav')
      ).status,
    ).toBe(404);
    const voice = await api()
      .post(`/api/v1/assignments/${id}/attempts/${a.id}/feedback-audio`)
      .set(t.auth)
      .attach('file', WAV, 'bravo.wav');
    expect(voice.status).toBe(201);
    const first = voice.body.attempt.feedbackAudio.url as string;
    const again = await api()
      .post(`/api/v1/assignments/${id}/attempts/${a.id}/feedback-audio`)
      .set(t.auth)
      .attach('file', WAV, 'bravo2.wav');
    expect(again.body.attempt.feedbackAudio.url).not.toBe(first);
    expect((await api().get(first)).status).toBe(404);

    // Hidden until published, then the student hears it.
    const hidden = await api().get(`/api/v1/assignments/${id}/attempts/${a.id}`).set(aya!.auth);
    expect(hidden.body.attempt.result).toBeUndefined();
    await api().post(`/api/v1/assignments/${id}/publish-results`).set(t.auth);
    const shown = await api().get(`/api/v1/assignments/${id}/attempts/${a.id}`).set(aya!.auth);
    expect(shown.body.attempt.result.feedbackAudio.mimeType).toBe('audio/wav');
    expect((await api().get('/api/v1/gradebook/student').set(aya!.auth)).body.average).toBe(20);
  });
});
