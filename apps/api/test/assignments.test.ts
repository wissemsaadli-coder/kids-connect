import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  currentSchoolYear,
  gradeAnswer,
  normalizeAnswer,
  questionSchema,
  studentQuestion,
  totalScore,
  wordAccuracy,
  type Question,
  type QuestionInput,
} from '@kc/shared';
import { SubmissionModel } from '../src/models/assignment.model.js';
import { api, createSchool, createUser, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

type Auth = Record<string, string>;
const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n');

const q = (input: QuestionInput): Question => questionSchema.parse(input);

describe('automatic grading', () => {
  it('grades every auto type, with partial credit where it applies', () => {
    const single = q({
      id: 'q1',
      type: 'single',
      points: 2,
      options: [
        { id: 'a', text: '3' },
        { id: 'b', text: '4' },
      ],
      correct: 'b',
    });
    expect(gradeAnswer(single, { type: 'single', choice: 'b' })).toBe(2);
    expect(gradeAnswer(single, { type: 'single', choice: 'a' })).toBe(0);
    expect(gradeAnswer(single, undefined)).toBe(0);
    expect(gradeAnswer(single, { type: 'truefalse', value: true })).toBe(0);

    const multi = {
      id: 'q2',
      type: 'multiple' as const,
      points: 4,
      options: ['a', 'b', 'c', 'd'].map((id) => ({ id, text: id })),
      correct: ['a', 'b'],
    };
    expect(gradeAnswer(q(multi), { type: 'multiple', choices: ['a'] })).toBe(0);
    expect(gradeAnswer(q(multi), { type: 'multiple', choices: ['b', 'a'] })).toBe(4);
    const partial = q({ ...multi, partialCredit: true });
    expect(gradeAnswer(partial, { type: 'multiple', choices: ['a'] })).toBe(2);
    expect(gradeAnswer(partial, { type: 'multiple', choices: ['a', 'c'] })).toBe(0);
    expect(gradeAnswer(partial, { type: 'multiple', choices: ['a', 'b', 'c'] })).toBe(2);

    const short = q({ id: 'q3', type: 'short', points: 1, accepted: ['Tunis', 'تونس'] });
    expect(gradeAnswer(short, { type: 'short', text: '  tunis. ' })).toBe(1);
    expect(gradeAnswer(short, { type: 'short', text: 'تُونِس' })).toBe(1);
    expect(gradeAnswer(short, { type: 'short', text: 'Sfax' })).toBe(0);

    const num = q({ id: 'q4', type: 'numeric', points: 1, answer: 3.14, tolerance: 0.01 });
    expect(gradeAnswer(num, { type: 'numeric', value: 3.15 })).toBe(1);
    expect(gradeAnswer(num, { type: 'numeric', value: 3.2 })).toBe(0);

    const blanks = q({
      id: 'q5',
      type: 'blanks',
      points: 2,
      text: 'Le [[chat]] mange la [[souris|sourie]].',
    });
    expect(gradeAnswer(blanks, { type: 'blanks', values: ['Chat', 'sourie'] })).toBe(2);
    expect(gradeAnswer(blanks, { type: 'blanks', values: ['chat', ''] })).toBe(1);

    const matching = q({
      id: 'q6',
      type: 'matching',
      points: 3,
      pairs: [
        { id: 'p1', left: 'chien', right: 'dog' },
        { id: 'p2', left: 'chat', right: 'cat' },
        { id: 'p3', left: 'oiseau', right: 'bird' },
      ],
    });
    expect(
      gradeAnswer(matching, { type: 'matching', pairs: { p1: 'p1', p2: 'p3', p3: 'p2' } }),
    ).toBe(1);

    const ordering = q({
      id: 'q7',
      type: 'ordering',
      points: 2,
      items: ['x', 'y', 'z', 'w'].map((id) => ({ id, text: id })),
    });
    expect(gradeAnswer(ordering, { type: 'ordering', order: ['x', 'y', 'z', 'w'] })).toBe(2);
    expect(gradeAnswer(ordering, { type: 'ordering', order: ['x', 'y', 'w', 'z'] })).toBe(1);

    const classification = q({
      id: 'q8',
      type: 'classification',
      points: 2,
      categories: [
        { id: 'c1', text: 'animaux' },
        { id: 'c2', text: 'fruits' },
      ],
      items: [
        { id: 'i1', text: 'pomme', category: 'c2' },
        { id: 'i2', text: 'lion', category: 'c1' },
      ],
    });
    expect(
      gradeAnswer(classification, { type: 'classification', groups: { i1: 'c2', i2: 'c2' } }),
    ).toBe(1);

    const media = '0123456789abcdef01234567';
    const label = q({
      id: 'q9',
      type: 'label',
      points: 2,
      media,
      spots: [
        { id: 's1', x: 10, y: 10, label: 'tête' },
        { id: 's2', x: 50, y: 80, label: 'pied' },
      ],
    });
    expect(gradeAnswer(label, { type: 'label', labels: { s1: 's1', s2: 's2' } })).toBe(2);
    expect(gradeAnswer(label, { type: 'label', labels: { s1: 's2' } })).toBe(0);

    const hotspot = q({
      id: 'qa',
      type: 'hotspot',
      points: 1,
      media,
      regions: [{ x: 50, y: 50, r: 10 }],
    });
    expect(gradeAnswer(hotspot, { type: 'hotspot', x: 55, y: 55 })).toBe(1);
    expect(gradeAnswer(hotspot, { type: 'hotspot', x: 70, y: 50 })).toBe(0);

    const dictation = q({
      id: 'qb',
      type: 'dictation',
      points: 4,
      media,
      text: 'Le soleil brille sur la mer.',
    });
    expect(gradeAnswer(dictation, { type: 'dictation', text: 'le soleil brille sur la mer' })).toBe(
      4,
    );
    expect(gradeAnswer(dictation, { type: 'dictation', text: 'le soleil brile sur la mer' })).toBe(
      3.25,
    );

    expect(
      gradeAnswer(q({ id: 'qc', type: 'long', points: 5 }), { type: 'long', text: 'x' }),
    ).toBeNull();
  });

  it('scales totals and counts questions left for the teacher', () => {
    const t = totalScore(
      { a: { auto: 2, max: 2 }, b: { auto: null, max: 3 }, c: { auto: 0, manual: 1, max: 5 } },
      20,
    );
    expect(t).toEqual({ points: 3, maxPoints: 10, pending: 1, score: 6 });
    expect(normalizeAnswer('  Élève!  ')).toBe('élève');
    expect(wordAccuracy('un deux trois', 'un deux trois quatre')).toBe(0.75);
  });

  it('never shows students the right answers, and shuffles the same way each time', () => {
    const ordering = q({
      id: 'q7',
      type: 'ordering',
      points: 2,
      items: ['x', 'y'].map((id) => ({ id, text: id })),
    });
    const view = studentQuestion(ordering, 'seed');
    expect(view).toEqual(studentQuestion(ordering, 'seed'));
    expect((view as { items: { id: string }[] }).items.map((i) => i.id)).toEqual(['y', 'x']);
    const blanks = q({
      id: 'q5',
      type: 'blanks',
      points: 2,
      text: 'A [[b]] c',
      mode: 'bank',
      distractors: ['z'],
    });
    const bv = studentQuestion(blanks, 's');
    expect(JSON.stringify(bv)).not.toContain('[[');
    expect((bv as { parts: string[] }).parts).toEqual(['A ', ' c']);
    const short = q({ id: 'q3', type: 'short', points: 1, accepted: ['secret'] });
    expect(JSON.stringify(studentQuestion(short, 's'))).not.toContain('secret');
  });

  it('rejects questions whose right answer is not one of the options', () => {
    const bad = questionSchema.safeParse({
      id: 'q1',
      type: 'single',
      points: 1,
      options: [
        { id: 'a', text: '1' },
        { id: 'b', text: '2' },
      ],
      correct: 'z',
    });
    expect(bad.success).toBe(false);
    expect(
      questionSchema.safeParse({ id: 'q1', type: 'blanks', points: 1, text: 'no gaps here' })
        .success,
    ).toBe(false);
  });
});

// ---- API ------------------------------------------------------------------------------------------

async function teacher() {
  const school = await createSchool();
  const t = await createUser('teacher', {
    teacherProfile: { school: school._id, subjects: ['arabic'], applicationStatus: 'decided' },
  });
  return { user: t, school, auth: bearer((await loginAs(t.email!)).token) };
}

async function makeClass(auth: Auth, name = '4ème A') {
  const res = await api()
    .post('/api/v1/classes')
    .set(auth)
    .send({
      name,
      grade: 4,
      subjects: ['mathematics'],
      schoolYear: currentSchoolYear(),
      visibility: 'private',
      joinMode: 'request',
    });
  expect(res.status).toBe(201);
  return res.body.class as { id: string };
}

async function addStudent(auth: Auth, classId: string, firstName = 'Aya') {
  const res = await api()
    .post(`/api/v1/classes/${classId}/students`)
    .set(auth)
    .send({ students: [{ firstName, lastName: 'Saidi' }] });
  expect(res.status).toBe(201);
  const s = res.body.students[0] as {
    id: string;
    username: string;
    password: string;
    parentKey: string;
  };
  return { ...s, auth: bearer((await loginAs(s.username, s.password)).token) };
}

const QUESTIONS: QuestionInput[] = [
  {
    id: 'q1',
    type: 'single',
    prompt: '2 + 2 ?',
    points: 2,
    options: [
      { id: 'a', text: '3' },
      { id: 'b', text: '4' },
    ],
    correct: 'b',
  },
  { id: 'q2', type: 'numeric', prompt: '10 / 4 ?', points: 2, answer: 2.5, tolerance: 0 },
  { id: 'q3', type: 'long', prompt: 'Explique.', points: 4 },
];

async function setup(kind = 'homework') {
  const t = await teacher();
  const cls = await makeClass(t.auth);
  const student = await addStudent(t.auth, cls.id);
  const created = await api()
    .post('/api/v1/assignments')
    .set(t.auth)
    .send({ title: 'Les fractions', kind, subject: 'mathematics', grade: 4, classes: [cls.id] });
  expect(created.status).toBe(201);
  const id = created.body.assignment.id as string;
  return { t, cls, student, id };
}

describe('assignments API', () => {
  it('lets a teacher build, publish and grade; students take it without seeing answers', async () => {
    const { t, student, id } = await setup();

    // Students do not see drafts; publishing needs questions.
    expect((await api().get(`/api/v1/assignments/${id}`).set(student.auth)).status).toBe(404);
    const empty = await api()
      .patch(`/api/v1/assignments/${id}`)
      .set(t.auth)
      .send({ status: 'published' });
    expect(empty.status).toBe(409);

    const saved = await api()
      .put(`/api/v1/assignments/${id}/questions`)
      .set(t.auth)
      .send({ questions: QUESTIONS });
    expect(saved.status).toBe(200);
    expect(saved.body.assignment.questionCount).toBe(3);
    const pub = await api()
      .patch(`/api/v1/assignments/${id}`)
      .set(t.auth)
      .send({ status: 'published', maxScore: 20, autoRelease: true });
    expect(pub.status).toBe(200);

    const list = await api().get('/api/v1/assignments').set(student.auth);
    expect(list.body.items).toHaveLength(1);
    const detail = await api().get(`/api/v1/assignments/${id}`).set(student.auth);
    expect(detail.body.assignment.canStart).toBe(true);
    expect(detail.body.assignment.questions).toBeUndefined();

    const start = await api().post(`/api/v1/assignments/${id}/attempts`).set(student.auth);
    expect(start.status).toBe(201);
    const attempt = start.body.attempt;
    expect(JSON.stringify(attempt)).not.toContain('"correct"');
    expect(JSON.stringify(attempt)).not.toContain('2.5');
    // Starting again resumes the same attempt.
    const again = await api().post(`/api/v1/assignments/${id}/attempts`).set(student.auth);
    expect(again.body.attempt.id).toBe(attempt.id);

    // Draft save drops answers to unknown questions or of the wrong type.
    const draft = await api()
      .put(`/api/v1/assignments/${id}/attempts/${attempt.id}/answers`)
      .set(student.auth)
      .send({
        answers: {
          q1: { type: 'single', choice: 'b' },
          q2: { type: 'single', choice: 'a' },
          zz: { type: 'long', text: 'x' },
        },
      });
    expect(draft.status).toBe(200);
    const stored = await SubmissionModel.findById(attempt.id).lean();
    expect(Object.keys(stored!.answers as object)).toEqual(['q1']);

    // Operators in answers are refused before anything runs.
    const evil = await api()
      .put(`/api/v1/assignments/${id}/attempts/${attempt.id}/answers`)
      .set(student.auth)
      .send({ answers: { q1: { type: 'single', choice: { $ne: 'x' } } } });
    expect(evil.status).toBe(400);

    const submit = await api()
      .post(`/api/v1/assignments/${id}/attempts/${attempt.id}/submit`)
      .set(student.auth)
      .send({
        answers: {
          q1: { type: 'single', choice: 'b' },
          q2: { type: 'numeric', value: 2.5 },
          q3: { type: 'long', text: 'Parce que.' },
        },
      });
    expect(submit.status).toBe(200);
    // A long answer waits for the teacher, so nothing is released yet.
    expect(submit.body.attempt.status).toBe('submitted');
    expect(submit.body.attempt.result).toBeUndefined();
    // Homework shows answers after the due date; there is none, so they show at once.
    expect(submit.body.attempt.answersShown).toBe(true);

    const resubmit = await api()
      .post(`/api/v1/assignments/${id}/attempts/${attempt.id}/submit`)
      .set(student.auth)
      .send({});
    expect(resubmit.status).toBe(409);
    // One attempt only (homework default).
    expect((await api().post(`/api/v1/assignments/${id}/attempts`).set(student.auth)).status).toBe(
      409,
    );

    // Teacher's view: who still needs grading.
    const subs = await api().get(`/api/v1/assignments/${id}/submissions`).set(t.auth);
    expect(subs.body.items).toHaveLength(1);
    expect(subs.body.items[0].best.pending).toBe(1);
    expect(subs.body.items[0].best.score).toBe(10); // 4 of 8 points so far, out of 20

    // Questions are locked once a student has started.
    const locked = await api()
      .put(`/api/v1/assignments/${id}/questions`)
      .set(t.auth)
      .send({ questions: QUESTIONS });
    expect(locked.status).toBe(409);

    const tooMany = await api()
      .patch(`/api/v1/assignments/${id}/attempts/${attempt.id}/grade`)
      .set(t.auth)
      .send({ scores: { q3: 5 } });
    expect(tooMany.status).toBe(400);
    const notReady = await api()
      .patch(`/api/v1/assignments/${id}/attempts/${attempt.id}/grade`)
      .set(t.auth)
      .send({ scores: { q1: 1 }, publish: true });
    expect(notReady.status).toBe(409);
    const graded = await api()
      .patch(`/api/v1/assignments/${id}/attempts/${attempt.id}/grade`)
      .set(t.auth)
      .send({ scores: { q3: 3, q1: null }, feedback: 'Bien !', publish: true });
    expect(graded.status).toBe(200);
    expect(graded.body.attempt.score).toBe(17.5); // 7 of 8 points

    const result = await api()
      .get(`/api/v1/assignments/${id}/attempts/${attempt.id}`)
      .set(student.auth);
    expect(result.body.attempt.result).toMatchObject({
      score: 17.5,
      maxScore: 20,
      feedback: 'Bien !',
    });
    expect(result.body.attempt.questions.find((x: { id: string }) => x.id === 'q3').score).toBe(3);
  });

  it('keeps assignments private to their teacher, school, targeted students and their parents', async () => {
    const { t, cls, student, id } = await setup('exercise');
    await api()
      .put(`/api/v1/assignments/${id}/questions`)
      .set(t.auth)
      .send({ questions: QUESTIONS.slice(0, 2) });
    await api().patch(`/api/v1/assignments/${id}`).set(t.auth).send({ status: 'published' });

    const other = await teacher();
    expect((await api().get(`/api/v1/assignments/${id}`).set(other.auth)).status).toBe(404);
    expect(
      (await api().patch(`/api/v1/assignments/${id}`).set(other.auth).send({ title: 'Pirate' }))
        .status,
    ).toBe(404);
    const otherClass = await makeClass(other.auth);
    const outsider = await addStudent(other.auth, otherClass.id, 'Omar');
    expect((await api().get(`/api/v1/assignments/${id}`).set(outsider.auth)).status).toBe(404);
    expect((await api().post(`/api/v1/assignments/${id}/attempts`).set(outsider.auth)).status).toBe(
      404,
    );

    // A teacher cannot target someone else's class or student.
    const foreign = await api()
      .post('/api/v1/assignments')
      .set(t.auth)
      .send({
        title: 'X y',
        kind: 'quiz',
        subject: 'mathematics',
        grade: 4,
        students: [outsider.id],
      });
    expect(foreign.status).toBe(400);
    const foreignClass = await api()
      .post('/api/v1/assignments')
      .set(t.auth)
      .send({
        title: 'X y',
        kind: 'quiz',
        subject: 'mathematics',
        grade: 4,
        classes: [otherClass.id],
      });
    expect(foreignClass.status).toBe(400);
    expect(
      (
        await api()
          .post('/api/v1/assignments')
          .set(student.auth)
          .send({ title: 'X y', kind: 'quiz', subject: 'mathematics', grade: 4, classes: [cls.id] })
      ).status,
    ).toBe(403);

    // The director of the school reads it, another director does not.
    const director = await createUser('director', { directorProfile: { school: t.school._id } });
    const dAuth = bearer((await loginAs(director.email!)).token);
    expect((await api().get(`/api/v1/assignments/${id}`).set(dAuth)).status).toBe(200);
    expect((await api().get(`/api/v1/assignments/${id}/submissions`).set(dAuth)).status).toBe(200);
    expect(
      (await api().patch(`/api/v1/assignments/${id}`).set(dAuth).send({ title: 'Nouveau' })).status,
    ).toBe(404);
    const otherDirector = await createUser('director', {
      directorProfile: { school: other.school._id },
    });
    const odAuth = bearer((await loginAs(otherDirector.email!)).token);
    expect((await api().get(`/api/v1/assignments/${id}`).set(odAuth)).status).toBe(404);

    // A linked parent sees the child's list, an unlinked one does not.
    const parent = await createUser('parent');
    const pAuth = bearer((await loginAs(parent.email!)).token);
    expect((await api().get(`/api/v1/assignments?child=${student.id}`).set(pAuth)).status).toBe(
      404,
    );
    const link = await api()
      .post('/api/v1/children/link')
      .set(pAuth)
      .send({ key: student.parentKey });
    expect(link.status).toBe(201);
    const plist = await api().get(`/api/v1/assignments?child=${student.id}`).set(pAuth);
    expect(plist.body.items).toHaveLength(1);
    const pdetail = await api().get(`/api/v1/assignments/${id}?child=${student.id}`).set(pAuth);
    expect(pdetail.status).toBe(200);
    expect(pdetail.body.assignment.canStart).toBe(false);
    expect((await api().post(`/api/v1/assignments/${id}/attempts`).set(pAuth)).status).toBe(404);

    // Exercise: auto-graded, released at once, answers shown, several attempts.
    const a1 = (await api().post(`/api/v1/assignments/${id}/attempts`).set(student.auth)).body
      .attempt;
    const s1 = await api()
      .post(`/api/v1/assignments/${id}/attempts/${a1.id}/submit`)
      .set(student.auth)
      .send({
        answers: { q1: { type: 'single', choice: 'a' }, q2: { type: 'numeric', value: 2.5 } },
      });
    expect(s1.body.attempt.result.score).toBe(10); // /20, the platform's default scale
    expect(s1.body.attempt.questions[0].solution).toBeDefined();
    const a2 = await api().post(`/api/v1/assignments/${id}/attempts`).set(student.auth);
    expect(a2.status).toBe(201);
    expect(a2.body.attempt.attempt).toBe(2);
    // The parent sees the submitted attempt but not the open one.
    expect(
      (
        await api()
          .get(`/api/v1/assignments/${id}/attempts/${a1.id}?child=${student.id}`)
          .set(pAuth)
      ).status,
    ).toBe(200);
    expect(
      (
        await api()
          .get(`/api/v1/assignments/${id}/attempts/${a2.body.attempt.id}?child=${student.id}`)
          .set(pAuth)
      ).status,
    ).toBe(404);
    // Another student's attempt is not reachable.
    const classmate = await addStudent(t.auth, cls.id, 'Sami');
    expect(
      (await api().get(`/api/v1/assignments/${id}/attempts/${a1.id}`).set(classmate.auth)).status,
    ).toBe(404);
  });

  it('submits for the student when the time is up, and closes after the due date', async () => {
    const { t, student, id } = await setup('quiz');
    await api()
      .put(`/api/v1/assignments/${id}/questions`)
      .set(t.auth)
      .send({ questions: QUESTIONS.slice(0, 1) });
    await api()
      .patch(`/api/v1/assignments/${id}`)
      .set(t.auth)
      .send({ status: 'published', timeLimit: 5, attempts: 2 });
    const a = (await api().post(`/api/v1/assignments/${id}/attempts`).set(student.auth)).body
      .attempt;
    expect(new Date(a.endsAt).getTime()).toBeGreaterThan(Date.now());
    await api()
      .put(`/api/v1/assignments/${id}/attempts/${a.id}/answers`)
      .set(student.auth)
      .send({ answers: { q1: { type: 'single', choice: 'b' } } });
    // Move the deadline into the past.
    await SubmissionModel.updateOne(
      { _id: a.id },
      { $set: { deadlineAt: new Date(Date.now() - 5 * 60_000) } },
    );
    const late = await api()
      .put(`/api/v1/assignments/${id}/attempts/${a.id}/answers`)
      .set(student.auth)
      .send({ answers: { q1: { type: 'single', choice: 'a' } } });
    expect(late.status).toBe(409);
    const view = await api().get(`/api/v1/assignments/${id}/attempts/${a.id}`).set(student.auth);
    expect(view.body.attempt.status).toBe('submitted');
    expect(view.body.attempt.autoSubmitted).toBe(true);
    expect(view.body.attempt.result.score).toBe(20); // the saved answer counted
    // Quiz answers wait for the due date; none is set, so they show.
    await api()
      .patch(`/api/v1/assignments/${id}`)
      .set(t.auth)
      .send({ dueAt: new Date(Date.now() - 60_000).toISOString() });
    // Past the due date without late work: no new attempt.
    expect((await api().post(`/api/v1/assignments/${id}/attempts`).set(student.auth)).status).toBe(
      409,
    );
  });

  it('checks files: prompt media of the right kind, answer files of the attempt only', async () => {
    const { t, student, id } = await setup('exercise');
    const pdf = await api()
      .post(`/api/v1/assignments/${id}/media`)
      .set(t.auth)
      .attach('file', PDF, 'x.pdf');
    expect(pdf.status).toBe(415); // prompts take images, audio or video
    const img = await api()
      .post(`/api/v1/assignments/${id}/media`)
      .set(t.auth)
      .attach('file', PNG, 'carte.png');
    expect(img.status).toBe(201);
    const fake = await api()
      .post(`/api/v1/assignments/${id}/media`)
      .set(t.auth)
      .attach('file', Buffer.from('<script>alert(1)</script>'), 'x.png');
    expect(fake.status).toBe(415);

    const bad = await api()
      .put(`/api/v1/assignments/${id}/questions`)
      .set(t.auth)
      .send({
        questions: [
          { id: 'q1', type: 'dictation', points: 2, media: img.body.media.id, text: 'Bonjour' },
        ],
      });
    expect(bad.status).toBe(400); // a dictation needs audio
    const ok = await api()
      .put(`/api/v1/assignments/${id}/questions`)
      .set(t.auth)
      .send({
        questions: [
          {
            id: 'q1',
            type: 'hotspot',
            points: 1,
            media: img.body.media.id,
            regions: [{ x: 50, y: 50, r: 10 }],
          },
          { id: 'q2', type: 'file', points: 2 },
        ],
      });
    expect(ok.status).toBe(200);
    expect(ok.body.assignment.media[img.body.media.id].url).toMatch(/^\/api\/v1\/media\//);
    await api().patch(`/api/v1/assignments/${id}`).set(t.auth).send({ status: 'published' });

    const a = (await api().post(`/api/v1/assignments/${id}/attempts`).set(student.auth)).body
      .attempt;
    expect(a.media[img.body.media.id]).toBeDefined();
    const file = await api()
      .post(`/api/v1/assignments/${id}/attempts/${a.id}/media`)
      .set(student.auth)
      .attach('file', PDF, 'devoir.pdf');
    expect(file.status).toBe(201);
    // A teacher's prompt file cannot be passed off as an answer.
    await api()
      .put(`/api/v1/assignments/${id}/attempts/${a.id}/answers`)
      .set(student.auth)
      .send({
        answers: {
          q1: { type: 'hotspot', x: 52, y: 49 },
          q2: { type: 'file', media: img.body.media.id },
        },
      });
    expect(Object.keys((await SubmissionModel.findById(a.id).lean())!.answers as object)).toEqual([
      'q1',
    ]);
    const done = await api()
      .post(`/api/v1/assignments/${id}/attempts/${a.id}/submit`)
      .set(student.auth)
      .send({
        answers: {
          q1: { type: 'hotspot', x: 52, y: 49 },
          q2: { type: 'file', media: file.body.media.id },
        },
      });
    expect(done.status).toBe(200);
    expect(done.body.attempt.media[file.body.media.id].name).toBe('devoir.pdf');

    // The signed link serves the file with safe headers.
    const served = await api().get(done.body.attempt.media[file.body.media.id].url);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('application/pdf');
    expect(served.headers['content-disposition']).toMatch(/^attachment/);

    // The teacher sees it waiting for grading; publish-results skips it.
    const pr = await api().post(`/api/v1/assignments/${id}/publish-results`).set(t.auth);
    expect(pr.body.published).toBe(0);
    const del = await api().delete(`/api/v1/assignments/${id}`).set(t.auth);
    expect(del.status).toBe(204);
    expect(await SubmissionModel.countDocuments({ assignment: id })).toBe(0);
    expect((await api().get(done.body.attempt.media[file.body.media.id].url)).status).toBe(404);
  });
});
