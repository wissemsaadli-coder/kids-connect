import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentSchoolYear } from '@kc/shared';
import { testOutbox } from '../src/mail/mailer.js';
import { CourseModel } from '../src/models/course.model.js';
import { announceLiveContent } from '../src/services/notifications.service.js';
import { api, app, createSchool, createUser, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

type Auth = Record<string, string>;
const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });

interface Note {
  id: string;
  type: string;
  params: Record<string, unknown>;
  link?: string;
  read: boolean;
}

async function inbox(auth: Auth, query = '') {
  const res = await api().get(`/api/v1/notifications${query}`).set(auth);
  expect(res.status).toBe(200);
  return res.body as { items: Note[]; unread: number; hasMore: boolean };
}
const ofType = async (auth: Auth, type: string) =>
  (await inbox(auth)).items.filter((n) => n.type === type);
const mailsTo = (to: string, subject: RegExp) =>
  testOutbox.filter((m) => m.to === to && m.kind === 'notification' && subject.test(m.subject));

async function setup() {
  const school = await createSchool();
  const teacher = await createUser('teacher', {
    firstName: 'Salma',
    lastName: 'Teacher',
    language: 'en',
    teacherProfile: { school: school._id, subjects: ['mathematics'], applicationStatus: 'decided' },
  });
  const t = { user: teacher, auth: bearer((await loginAs(teacher.email!)).token) };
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
  const parentUser = await createUser('parent', { language: 'fr' });
  const parent = { user: parentUser, auth: bearer((await loginAs(parentUser.email!)).token) };
  await api()
    .post('/api/v1/children/link')
    .set(parent.auth)
    .send({ key: students[0]!.parentKey })
    .expect((r) => expect(r.status).toBeLessThan(300));
  return { school, t, cls, students, parent };
}

async function publishedAssignment(auth: Auth, classId: string, withEssay = false) {
  const id = (
    await api()
      .post('/api/v1/assignments')
      .set(auth)
      .send({
        title: 'Halves',
        kind: 'exercise',
        subject: 'mathematics',
        grade: 4,
        classes: [classId],
      })
  ).body.assignment.id as string;
  await api()
    .put(`/api/v1/assignments/${id}/questions`)
    .set(auth)
    .send({
      questions: [
        { id: 'q1', type: 'truefalse', points: 1, correct: true },
        ...(withEssay ? [{ id: 'q2', type: 'long', prompt: 'Why?', points: 2 }] : []),
      ],
    })
    .expect(200);
  await api()
    .patch(`/api/v1/assignments/${id}`)
    .set(auth)
    .send({ status: 'published' })
    .expect(200);
  return id;
}

async function submit(auth: Auth, id: string, essay = false) {
  const a = (await api().post(`/api/v1/assignments/${id}/attempts`).set(auth)).body.attempt;
  const res = await api()
    .post(`/api/v1/assignments/${id}/attempts/${a.id}/submit`)
    .set(auth)
    .send({
      answers: {
        q1: { type: 'truefalse', value: true },
        ...(essay ? { q2: { type: 'long', text: 'Because.' } } : {}),
      },
    });
  expect(res.status).toBe(200);
  return res.body.attempt as { id: string };
}

describe('notifications', () => {
  it('announces assignments and results to students and parents, and work to mark to teachers', async () => {
    const { t, cls, students, parent } = await setup();
    const [aya, omar] = students;

    const id = await publishedAssignment(t.auth, cls.id);
    const forAya = await ofType(aya!.auth, 'assignment_published');
    expect(forAya).toHaveLength(1);
    expect(forAya[0]).toMatchObject({ link: `/app/assignments/${id}`, read: false });
    expect(forAya[0]!.params).toMatchObject({ title: 'Halves', teacherName: 'Salma Teacher' });
    expect(await ofType(omar!.auth, 'assignment_published')).toHaveLength(1);
    const forParent = await ofType(parent.auth, 'assignment_published');
    expect(forParent).toHaveLength(1);
    expect(forParent[0]!.params.childName).toBe('Aya');
    expect(forParent[0]!.link).toBe(`/app/children/${aya!.id}`);
    // Off by default by e-mail.
    expect(mailsTo(parent.user.email!, /Halves/)).toHaveLength(0);

    // Publishing again (or editing) does not repeat the notice.
    await api().patch(`/api/v1/assignments/${id}`).set(t.auth).send({ status: 'draft' });
    await api().patch(`/api/v1/assignments/${id}`).set(t.auth).send({ status: 'published' });
    expect(await ofType(aya!.auth, 'assignment_published')).toHaveLength(1);

    // Instant result: the parent hears about it (in-app and e-mail, in French); the student saw it on screen.
    await submit(aya!.auth, id);
    expect(await ofType(aya!.auth, 'result_published')).toHaveLength(0);
    expect(await ofType(parent.auth, 'result_published')).toHaveLength(1);
    const mail = mailsTo(parent.user.email!, /Halves/);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.subject).toBe('Résultat disponible : Halves');
    expect(mail[0]!.text).toContain(`/app/children/${aya!.id}`);

    // Work with a question to mark: the teacher is told; publishing the mark tells the student.
    const essay = await publishedAssignment(t.auth, cls.id, true);
    const attempt = await submit(omar!.auth, essay, true);
    const toMark = await ofType(t.auth, 'submission_to_grade');
    expect(toMark).toHaveLength(1);
    expect(toMark[0]!.params.studentName).toBe('Omar Zid');
    expect(toMark[0]!.link).toBe(`/app/assignments/${essay}/attempts/${attempt.id}`);
    await api()
      .patch(`/api/v1/assignments/${essay}/attempts/${attempt.id}/grade`)
      .set(t.auth)
      .send({ scores: { q2: 2 }, publish: true })
      .expect(200);
    expect(await ofType(omar!.auth, 'result_published')).toHaveLength(1);
  });

  it('lists, counts and marks as read only your own notifications', async () => {
    const { t, cls, students } = await setup();
    const [aya, omar] = students;
    await publishedAssignment(t.auth, cls.id);
    await publishedAssignment(t.auth, cls.id);
    const mine = await inbox(aya!.auth);
    expect(mine.unread).toBe(2);
    const page = await inbox(aya!.auth, '?limit=1');
    expect(page.items).toHaveLength(1);
    expect(page.hasMore).toBe(true);
    const next = await inbox(aya!.auth, `?limit=1&before=${page.items[0]!.id}`);
    expect(next.items[0]!.id).not.toBe(page.items[0]!.id);

    // Someone else's ids are ignored.
    const theirs = await inbox(omar!.auth);
    await api()
      .post('/api/v1/notifications/read')
      .set(aya!.auth)
      .send({ ids: [theirs.items[0]!.id] })
      .expect(200);
    expect((await inbox(omar!.auth)).unread).toBe(2);

    const one = await api()
      .post('/api/v1/notifications/read')
      .set(aya!.auth)
      .send({ ids: [mine.items[0]!.id] });
    expect(one.body.unread).toBe(1);
    expect((await inbox(aya!.auth, '?unread=true')).items).toHaveLength(1);
    const all = await api().post('/api/v1/notifications/read').set(aya!.auth).send({ all: true });
    expect(all.body.unread).toBe(0);

    expect(
      (await api().post('/api/v1/notifications/read').set(aya!.auth).send({ all: false })).status,
    ).toBe(400);
    expect((await api().get('/api/v1/notifications')).status).toBe(401);
  });

  it('respects e-mail preferences', async () => {
    const { t, cls, students, parent } = await setup();
    const prefs = await api().get('/api/v1/notifications/preferences').set(parent.auth);
    expect(prefs.body.email).toMatchObject({ result_published: true, assignment_published: false });
    expect(prefs.body.email.teacher_application).toBeUndefined();
    // Teacher-only switches are not offered to parents.
    expect(prefs.body.email.join_request).toBeUndefined();
    expect(prefs.body.email.submission_to_grade).toBeUndefined();

    const bad = await api()
      .put('/api/v1/notifications/preferences')
      .set(parent.auth)
      .send({ teacher_application: true });
    expect(bad.status).toBe(400);
    const proto = await api()
      .put('/api/v1/notifications/preferences')
      .set(parent.auth)
      .send({ __proto__: { x: 1 }, result_published: 'yes' });
    expect(proto.status).toBe(400);

    const saved = await api()
      .put('/api/v1/notifications/preferences')
      .set(parent.auth)
      .send({ result_published: false, assignment_published: true });
    expect(saved.status).toBe(200);
    expect(saved.body.email).toMatchObject({ result_published: false, assignment_published: true });

    const id = await publishedAssignment(t.auth, cls.id);
    await submit(students[0]!.auth, id);
    expect(mailsTo(parent.user.email!, /Nouveau devoir : Halves/)).toHaveLength(1);
    expect(mailsTo(parent.user.email!, /Résultat/)).toHaveLength(0);
    // In-app notices still arrive.
    expect(await ofType(parent.auth, 'result_published')).toHaveLength(1);
  });

  it('announces scheduled courses once, when their time comes', async () => {
    const { t, cls, students } = await setup();
    const [aya] = students;
    const courseId = (
      await api()
        .post('/api/v1/courses')
        .set(t.auth)
        .send({ title: 'Fractions', subject: 'mathematics', grade: 4, classes: [cls.id] })
    ).body.course.id as string;
    const ch = await api()
      .post(`/api/v1/courses/${courseId}/chapters`)
      .set(t.auth)
      .send({ title: 'One' });
    await api()
      .post(`/api/v1/courses/${courseId}/lessons`)
      .set(t.auth)
      .send({ chapterId: ch.body.chapterId, title: 'Halves' })
      .expect(201);
    const later = new Date(Date.now() + 3_600_000);
    await api()
      .patch(`/api/v1/courses/${courseId}`)
      .set(t.auth)
      .send({ status: 'published', publishAt: later.toISOString() })
      .expect(200);
    expect(await ofType(aya!.auth, 'course_published')).toHaveLength(0);

    await announceLiveContent(new Date(later.getTime() + 60_000));
    await announceLiveContent(new Date(later.getTime() + 120_000));
    const notes = await ofType(aya!.auth, 'course_published');
    expect(notes).toHaveLength(1);
    expect(notes[0]!.link).toBe(`/app/courses/${courseId}`);

    // Content that opened long ago is marked without notifying anyone.
    const old = await CourseModel.create({
      teacher: t.user._id,
      title: 'Old',
      subject: 'mathematics',
      grade: 4,
      classes: [cls.id],
      status: 'published',
      publishedAt: new Date(Date.now() - 3 * 86_400_000),
    });
    await announceLiveContent();
    expect(await ofType(aya!.auth, 'course_published')).toHaveLength(1);
    expect((await CourseModel.findById(old._id).lean())!.notifiedAt).toBeInstanceOf(Date);
  });

  it('tells parents about absences once, and teachers about join requests', async () => {
    const { t, cls, students, parent } = await setup();
    const date = new Date().toISOString().slice(0, 10);
    const save = (status: string) =>
      api()
        .put(`/api/v1/classes/${cls.id}/attendance`)
        .set(t.auth)
        .send({
          date,
          records: [
            { student: students[0]!.id, status },
            { student: students[1]!.id, status: 'present' },
          ],
        })
        .expect(200);
    await save('absent');
    await save('absent');
    let notes = await ofType(parent.auth, 'absence');
    expect(notes).toHaveLength(1);
    expect(notes[0]!.params).toMatchObject({
      childName: 'Aya',
      status: 'absent',
      date,
      className: '4A',
    });
    expect(mailsTo(parent.user.email!, /Absence de Aya/)).toHaveLength(1);
    await save('late');
    notes = await ofType(parent.auth, 'absence');
    expect(notes.map((n) => n.params.status)).toEqual(['late', 'absent']);

    // Join request to a public class, then the decision.
    const club = (
      await api()
        .post('/api/v1/classes')
        .set(t.auth)
        .send({
          name: 'Club',
          grade: 4,
          subjects: ['mathematics'],
          schoolYear: currentSchoolYear(),
          visibility: 'public',
          joinMode: 'request',
        })
    ).body.class as { id: string };
    const kid = await createUser('student', { firstName: 'Lina', lastName: 'Kh' });
    const kidAuth = bearer((await loginAs(kid.username!)).token);
    await api().post(`/api/v1/classes/${club.id}/join-requests`).set(kidAuth).send({}).expect(201);
    const asks = await ofType(t.auth, 'join_request');
    expect(asks).toHaveLength(1);
    expect(asks[0]!.params).toMatchObject({ className: 'Club', studentName: 'Lina Kh' });
    expect(mailsTo(t.user.email!, /Request to join Club/)).toHaveLength(1);
    const pending = await api().get(`/api/v1/classes/${club.id}/join-requests`).set(t.auth);
    await api()
      .post(`/api/v1/classes/${club.id}/join-requests/${pending.body.items[0].id}`)
      .set(t.auth)
      .send({ decision: 'accept' })
      .expect(200);
    const decided = await ofType(kidAuth, 'join_decided');
    expect(decided[0]!.params).toMatchObject({ accepted: true, className: 'Club' });
  });

  it('streams new notifications live to the signed-in user only', async () => {
    const { t, cls, students } = await setup();
    const [aya] = students;
    expect((await api().get('/api/v1/notifications/stream')).status).toBe(401);

    const server = app.listen(0);
    const port = (server.address() as AddressInfo).port;
    const ctrl = new AbortController();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/notifications/stream`, {
        headers: { ...aya!.auth, Origin: 'http://localhost:5173' },
        signal: ctrl.signal,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const nextEvent = async () => {
        for (;;) {
          const end = buffer.indexOf('\n\n');
          if (end >= 0) {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const data = block.split('\n').find((l) => l.startsWith('data: '));
            if (data) return JSON.parse(data.slice(6)) as { unread: number; notification?: Note };
            continue;
          }
          const { value, done } = await reader.read();
          if (done) throw new Error('stream closed');
          buffer += decoder.decode(value, { stream: true });
        }
      };
      expect(await nextEvent()).toEqual({ type: 'notification', unread: 0 });
      await publishedAssignment(t.auth, cls.id);
      const live = await nextEvent();
      expect(live.unread).toBe(1);
      expect(live.notification).toMatchObject({ type: 'assignment_published', read: false });
    } finally {
      ctrl.abort();
      await new Promise((r) => server.close(r));
    }
  });
});

describe('announcements', () => {
  it('reaches the class and its parents, and only them', async () => {
    const { school, t, cls, students, parent } = await setup();
    const [aya] = students;

    const other = await createUser('teacher', {
      teacherProfile: { school: school._id, subjects: ['arabic'], applicationStatus: 'decided' },
    });
    const otherAuth = bearer((await loginAs(other.email!)).token);
    const post = (auth: Auth, body: Record<string, unknown>) =>
      api().post('/api/v1/announcements').set(auth).send(body);
    expect((await post(otherAuth, { classes: [cls.id], title: 'Hi', body: 'x' })).status).toBe(404);
    expect((await post(aya!.auth, { classes: [cls.id], title: 'Hi', body: 'x' })).status).toBe(403);
    expect((await post(t.auth, { classes: [cls.id], title: 'H', body: 'x' })).status).toBe(400);

    const created = await post(t.auth, {
      classes: [cls.id],
      title: 'Trip on Friday',
      body: 'Bring a hat.',
    });
    expect(created.status).toBe(201);
    expect(created.body.notified).toBe(2);
    const annId = created.body.announcement.id as string;
    expect((await ofType(aya!.auth, 'announcement'))[0]!.params).toMatchObject({
      title: 'Trip on Friday',
      className: '4A',
      teacherName: 'Salma Teacher',
    });
    expect((await ofType(parent.auth, 'announcement'))[0]!.params.childName).toBe('Aya');
    expect(mailsTo(parent.user.email!, /Annonce : Trip on Friday/)).toHaveLength(1);

    // Teacher-only note: parents do not see it.
    await post(t.auth, { classes: [cls.id], title: 'Students only', body: 'x', parents: false });
    const forParent = await api().get(`/api/v1/announcements?child=${aya!.id}`).set(parent.auth);
    expect(forParent.body.items.map((a: { title: string }) => a.title)).toEqual(['Trip on Friday']);
    const forAya = await api().get('/api/v1/announcements').set(aya!.auth);
    expect(forAya.body.items).toHaveLength(2);
    expect(forAya.body.items[0].canDelete).toBe(false);

    // Outsiders: another student and a parent asking for a child that is not theirs.
    const outsider = await createUser('student');
    const outAuth = bearer((await loginAs(outsider.username!)).token);
    expect((await api().get('/api/v1/announcements').set(outAuth)).body.items).toEqual([]);
    expect((await api().get(`/api/v1/announcements?class=${cls.id}`).set(outAuth)).status).toBe(
      404,
    );
    expect(
      (await api().get(`/api/v1/announcements?child=${students[1]!.id}`).set(parent.auth)).status,
    ).toBe(404);

    // Only the author deletes; the notices go with it.
    expect((await api().delete(`/api/v1/announcements/${annId}`).set(otherAuth)).status).toBe(404);
    expect((await api().delete(`/api/v1/announcements/${annId}`).set(t.auth)).status).toBe(204);
    expect(await ofType(aya!.auth, 'announcement')).toHaveLength(1);
    expect(await ofType(parent.auth, 'announcement')).toHaveLength(0);
  });
});
