import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentSchoolYear, youtubeId } from '@kc/shared';
import { signUrlToken, verifyUrlToken } from '../src/lib/crypto.js';
import { api, createSchool, createUser, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

type Auth = Record<string, string>;
const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

async function teacher() {
  const school = await createSchool();
  const t = await createUser('teacher', {
    teacherProfile: { school: school._id, subjects: ['arabic'], applicationStatus: 'decided' },
  });
  return { user: t, school, auth: bearer((await loginAs(t.email!)).token) };
}

async function login(u: { email?: string | null; username?: string | null }) {
  return bearer((await loginAs((u.email ?? u.username)!)).token);
}

async function makeClass(auth: Auth) {
  const res = await api()
    .post('/api/v1/classes')
    .set(auth)
    .send({
      name: '4ème A',
      grade: 4,
      subjects: ['mathematics'],
      schoolYear: currentSchoolYear(),
      visibility: 'private',
      joinMode: 'request',
    });
  expect(res.status).toBe(201);
  return res.body.class as { id: string };
}

async function addStudent(auth: Auth, classId: string) {
  const res = await api()
    .post(`/api/v1/classes/${classId}/students`)
    .set(auth)
    .send({ students: [{ firstName: 'Aya', lastName: 'Saidi' }] });
  expect(res.status).toBe(201);
  const s = res.body.students[0] as {
    id: string;
    username: string;
    password: string;
    parentKey: string;
  };
  return { ...s, auth: bearer((await loginAs(s.username, s.password)).token) };
}

/** A teacher with a class, one student, and a course with 1 chapter and 2 lessons. */
async function setup() {
  const t = await teacher();
  const cls = await makeClass(t.auth);
  const student = await addStudent(t.auth, cls.id);
  const created = await api()
    .post('/api/v1/courses')
    .set(t.auth)
    .send({ title: 'Les fractions', subject: 'mathematics', grade: 4, classes: [cls.id] });
  expect(created.status).toBe(201);
  const courseId = created.body.course.id as string;
  const ch = await api()
    .post(`/api/v1/courses/${courseId}/chapters`)
    .set(t.auth)
    .send({ title: 'Chapitre 1' });
  expect(ch.status).toBe(201);
  const chapterId = ch.body.chapterId as string;
  const lessons: string[] = [];
  for (const title of ['Moitié', 'Quart']) {
    const l = await api()
      .post(`/api/v1/courses/${courseId}/lessons`)
      .set(t.auth)
      .send({ chapterId, title });
    expect(l.status).toBe(201);
    lessons.push(l.body.lesson.id);
  }
  return { t, cls, student, courseId, chapterId, lessons };
}

describe('helpers', () => {
  it('reads YouTube ids from common links only', () => {
    expect(youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3')).toBe('dQw4w9WgXcQ');
    expect(youtubeId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeId('https://youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(youtubeId('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeUndefined();
    expect(youtubeId('javascript:alert(1)')).toBeUndefined();
  });

  it('signs file URLs that expire and cannot be altered', () => {
    const now = Date.now();
    const token = signUrlToken('abc', 60, now);
    expect(verifyUrlToken(token, now)).toBe('abc');
    expect(verifyUrlToken(token, now + 61_000)).toBeUndefined();
    expect(verifyUrlToken(token.replace('abc', 'abd'), now)).toBeUndefined();
    const [id, , mac] = token.split('.');
    expect(verifyUrlToken(`${id}.${Math.floor(now / 1000) + 9999}.${mac}`, now)).toBeUndefined();
  });
});

describe('course builder', () => {
  it('creates a course only for the teacher’s own classes', async () => {
    const a = await teacher();
    const b = await teacher();
    const bClass = await makeClass(b.auth);
    const res = await api()
      .post('/api/v1/courses')
      .set(a.auth)
      .send({ title: 'Lecture', subject: 'arabic', grade: 4, classes: [bClass.id] });
    expect(res.status).toBe(400);
    const student = await createUser('student');
    const asStudent = await api()
      .post('/api/v1/courses')
      .set(await login(student))
      .send({ title: 'Lecture', subject: 'arabic', grade: 4, classes: [bClass.id] });
    expect(asStudent.status).toBe(403);
  });

  it('builds an outline, saves blocks and reorders lessons', async () => {
    const { t, courseId, chapterId, lessons } = await setup();
    const img = await api()
      .post(`/api/v1/courses/${courseId}/media`)
      .set(t.auth)
      .attach('file', PNG, 'fraction.png');
    expect(img.status).toBe(201);
    expect(img.body.media.kind).toBe('image');
    const pdf = await api()
      .post(`/api/v1/courses/${courseId}/media`)
      .set(t.auth)
      .attach('file', PDF, '../../fiche.pdf');
    expect(pdf.body.media).toMatchObject({ kind: 'file', name: 'fiche.pdf' });

    const save = await api()
      .put(`/api/v1/courses/${courseId}/lessons/${lessons[0]}`)
      .set(t.auth)
      .send({
        title: 'La moitié',
        blocks: [
          { type: 'heading', text: 'Partager en deux' },
          { type: 'text', text: '<script>alert(1)</script> Une pizza coupée en 2.' },
          { type: 'image', media: img.body.media.id, caption: 'Une moitié' },
          { type: 'file', media: pdf.body.media.id, label: 'Fiche' },
          { type: 'youtube', videoId: 'https://youtu.be/dQw4w9WgXcQ' },
          { type: 'link', url: 'https://www.edunet.tn', label: 'Edunet' },
          { type: 'text', text: 'ignored', extra: 'dropped' },
        ],
      });
    expect(save.status).toBe(200);

    // A file used as the wrong kind, a file of another course, and http links are refused.
    const wrongKind = await api()
      .put(`/api/v1/courses/${courseId}/lessons/${lessons[0]}`)
      .set(t.auth)
      .send({ title: 'x', blocks: [{ type: 'video', media: img.body.media.id }] });
    expect(wrongKind.status).toBe(400);
    const other = await setup();
    const foreign = await api()
      .put(`/api/v1/courses/${other.courseId}/lessons/${other.lessons[0]}`)
      .set(other.t.auth)
      .send({ title: 'x', blocks: [{ type: 'image', media: img.body.media.id }] });
    expect(foreign.status).toBe(400);
    const http = await api()
      .put(`/api/v1/courses/${courseId}/lessons/${lessons[0]}`)
      .set(t.auth)
      .send({ title: 'x', blocks: [{ type: 'link', url: 'javascript:alert(1)' }] });
    expect(http.status).toBe(400);

    const lesson = await api().get(`/api/v1/courses/${courseId}/lessons/${lessons[0]}`).set(t.auth);
    expect(lesson.status).toBe(200);
    const blocks = lesson.body.lesson.blocks;
    expect(blocks.map((b: { type: string }) => b.type)).toEqual([
      'heading',
      'text',
      'image',
      'file',
      'youtube',
      'link',
      'text',
    ]);
    expect(blocks[4].videoId).toBe('dQw4w9WgXcQ');
    expect(blocks[6]).toEqual({ type: 'text', text: 'ignored' });
    expect(lesson.body.lesson.next).toEqual({ id: lessons[1], title: 'Quart' });

    // The signed URL serves the file to anyone holding it, with safe headers and byte ranges.
    const url = blocks[2].media.url as string;
    const file = await api().get(url);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.headers['content-security-policy']).toContain('sandbox');
    const part = await api().get(url).set('Range', 'bytes=0-7');
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 0-7/${PNG.length}`);
    expect((await api().get(url).set('Range', 'bytes=9999-')).status).toBe(416);
    const pdfFile = await api().get(blocks[3].media.url);
    expect(pdfFile.headers['content-disposition']).toMatch(/^attachment/);
    expect((await api().get(url.replace(/.$/, url.endsWith('A') ? 'B' : 'A'))).status).toBe(404);

    // Reorder: second chapter, then move lesson 2 into it first.
    const ch2 = await api()
      .post(`/api/v1/courses/${courseId}/chapters`)
      .set(t.auth)
      .send({ title: 'Chapitre 2' });
    const outline = await api()
      .put(`/api/v1/courses/${courseId}/outline`)
      .set(t.auth)
      .send({
        chapters: [
          { id: ch2.body.chapterId, lessons: [lessons[1]] },
          { id: chapterId, lessons: [lessons[0]] },
        ],
      });
    expect(outline.status).toBe(200);
    expect(outline.body.course.chapters.map((c: { title: string }) => c.title)).toEqual([
      'Chapitre 2',
      'Chapitre 1',
    ]);
    // Dropping or duplicating a lesson is refused.
    const lossy = await api()
      .put(`/api/v1/courses/${courseId}/outline`)
      .set(t.auth)
      .send({
        chapters: [
          { id: ch2.body.chapterId, lessons: [lessons[1], lessons[1]] },
          { id: chapterId, lessons: [] },
        ],
      });
    expect(lossy.status).toBe(409);

    // Renaming and deleting a chapter removes its lessons.
    await api()
      .patch(`/api/v1/courses/${courseId}/chapters/${chapterId}`)
      .set(t.auth)
      .send({ title: 'Les moitiés' })
      .expect(200);
    const del = await api().delete(`/api/v1/courses/${courseId}/chapters/${chapterId}`).set(t.auth);
    expect(del.body.course.lessonCount).toBe(1);
    expect(
      (await api().get(`/api/v1/courses/${courseId}/lessons/${lessons[0]}`).set(t.auth)).status,
    ).toBe(404);
  });

  it('refuses disguised and oversized files', async () => {
    const { t, courseId } = await setup();
    const fake = await api()
      .post(`/api/v1/courses/${courseId}/media`)
      .set(t.auth)
      .attach('file', Buffer.from('<html><script>alert(1)</script>'), 'cours.png');
    expect(fake.status).toBe(415);
    expect(fake.body.error.code).toBe('FILE_INVALID');
    const big = Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]);
    const tooBig = await api()
      .post(`/api/v1/courses/${courseId}/media`)
      .set(t.auth)
      .attach('file', big, 'big.png');
    expect(tooBig.status).toBe(413);
  });
});

describe('publishing and access', () => {
  it('shows courses to students only once published and only for their classes', async () => {
    const { t, cls, student, courseId, lessons } = await setup();
    const outsider = await createUser('student');
    const outsiderAuth = await login(outsider);

    // Draft: hidden from the student.
    expect((await api().get('/api/v1/courses').set(student.auth)).body.items).toEqual([]);
    expect((await api().get(`/api/v1/courses/${courseId}`).set(student.auth)).status).toBe(404);

    // Scheduled in the future: still hidden.
    const later = new Date(Date.now() + 3_600_000).toISOString();
    const scheduled = await api()
      .patch(`/api/v1/courses/${courseId}`)
      .set(t.auth)
      .send({ status: 'published', publishAt: later });
    expect(scheduled.status).toBe(200);
    expect(scheduled.body.course.live).toBe(false);
    expect((await api().get(`/api/v1/courses/${courseId}`).set(student.auth)).status).toBe(404);

    // Published now: visible to members, not to others.
    await api()
      .patch(`/api/v1/courses/${courseId}`)
      .set(t.auth)
      .send({ publishAt: null })
      .expect(200);
    const list = await api().get('/api/v1/courses').set(student.auth);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].progress).toEqual({ done: 0, total: 2 });
    expect((await api().get(`/api/v1/courses/${courseId}`).set(outsiderAuth)).status).toBe(404);
    expect(
      (await api().get(`/api/v1/courses/${courseId}/lessons/${lessons[0]}`).set(outsiderAuth))
        .status,
    ).toBe(404);

    // Students read but never edit.
    expect(
      (await api().patch(`/api/v1/courses/${courseId}`).set(student.auth).send({ title: 'Hack' }))
        .status,
    ).toBe(404);
    expect(
      (
        await api()
          .post(`/api/v1/courses/${courseId}/media`)
          .set(student.auth)
          .attach('file', PNG, 'x.png')
      ).status,
    ).toBe(404);

    // Progress: mark done twice (idempotent), then undo.
    const done = await api()
      .post(`/api/v1/courses/${courseId}/lessons/${lessons[0]}/done`)
      .set(student.auth);
    expect(done.body.progress).toEqual({ done: 1, total: 2 });
    await api()
      .post(`/api/v1/courses/${courseId}/lessons/${lessons[0]}/done`)
      .set(student.auth)
      .expect(200);
    const detail = await api().get(`/api/v1/courses/${courseId}`).set(student.auth);
    expect(detail.body.course.progress).toEqual({ done: 1, total: 2 });
    expect(detail.body.course.chapters[0].lessons[0].done).toBe(true);
    const lesson = await api()
      .get(`/api/v1/courses/${courseId}/lessons/${lessons[0]}`)
      .set(student.auth);
    expect(lesson.body.lesson.done).toBe(true);
    const undo = await api()
      .delete(`/api/v1/courses/${courseId}/lessons/${lessons[0]}/done`)
      .set(student.auth);
    expect(undo.body.progress).toEqual({ done: 0, total: 2 });
    // Teachers cannot mark progress.
    expect(
      (await api().post(`/api/v1/courses/${courseId}/lessons/${lessons[0]}/done`).set(t.auth))
        .status,
    ).toBe(404);

    // Parents of the child see the course and its progress; other parents do not.
    await api()
      .post(`/api/v1/courses/${courseId}/lessons/${lessons[1]}/done`)
      .set(student.auth)
      .expect(200);
    const mum = await createUser('parent');
    const mumAuth = await login(mum);
    await api()
      .post('/api/v1/children/link')
      .set(mumAuth)
      .send({ key: student.parentKey })
      .expect(201);
    const child = await api().get(`/api/v1/children/${student.id}`).set(mumAuth);
    expect(child.body.courses[0].progress).toEqual({ done: 1, total: 2 });
    const asParent = await api()
      .get(`/api/v1/courses/${courseId}?child=${student.id}`)
      .set(mumAuth);
    expect(asParent.body.course.access).toBe('parent');
    expect(asParent.body.course.progress).toEqual({ done: 1, total: 2 });
    const otherParent = await login(await createUser('parent'));
    expect((await api().get(`/api/v1/courses/${courseId}`).set(otherParent)).status).toBe(404);
    expect((await api().get(`/api/v1/courses?child=${student.id}`).set(otherParent)).status).toBe(
      404,
    );

    // Directors read their school's courses; another school's director does not.
    const director = await login(
      await createUser('director', { directorProfile: { school: t.school._id } }),
    );
    expect((await api().get('/api/v1/courses').set(director)).body.items).toHaveLength(1);
    expect((await api().get(`/api/v1/courses/${courseId}`).set(director)).body.course.access).toBe(
      'school',
    );
    expect(
      (await api().patch(`/api/v1/courses/${courseId}`).set(director).send({ title: 'Nouveau' }))
        .status,
    ).toBe(404);
    const otherDirector = await login(
      await createUser('director', { directorProfile: { school: (await createSchool())._id } }),
    );
    expect((await api().get(`/api/v1/courses/${courseId}`).set(otherDirector)).status).toBe(404);

    // Teacher filter by class and deletion clean up.
    const byClass = await api().get(`/api/v1/courses?classId=${cls.id}`).set(t.auth);
    expect(byClass.body.items).toHaveLength(1);
    await api().delete(`/api/v1/courses/${courseId}`).set(t.auth).expect(204);
    expect((await api().get('/api/v1/courses').set(student.auth)).body.items).toEqual([]);
  });

  it('cannot publish an empty course', async () => {
    const t = await teacher();
    const cls = await makeClass(t.auth);
    const c = await api()
      .post('/api/v1/courses')
      .set(t.auth)
      .send({ title: 'Vide', subject: 'mathematics', grade: 4, classes: [cls.id] });
    const res = await api()
      .patch(`/api/v1/courses/${c.body.course.id}`)
      .set(t.auth)
      .send({ status: 'published' });
    expect(res.status).toBe(409);
  });

  it('removes a deleted lesson from progress totals', async () => {
    const { t, student, courseId, lessons } = await setup();
    await api()
      .patch(`/api/v1/courses/${courseId}`)
      .set(t.auth)
      .send({ status: 'published' })
      .expect(200);
    await api()
      .post(`/api/v1/courses/${courseId}/lessons/${lessons[1]}/done`)
      .set(student.auth)
      .expect(200);
    await api().delete(`/api/v1/courses/${courseId}/lessons/${lessons[1]}`).set(t.auth).expect(204);
    const list = await api().get('/api/v1/courses').set(student.auth);
    expect(list.body.items[0].progress).toEqual({ done: 0, total: 1 });
  });
});
