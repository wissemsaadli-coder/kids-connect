import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentSchoolYear } from '@kc/shared';
import { NotificationModel } from '../src/models/notification.model.js';
import { StudentBadgeModel } from '../src/models/reward.model.js';
import { SettingModel } from '../src/models/setting.model.js';
import { clearSettingsCache } from '../src/services/settings.service.js';
import { syncRewards } from '../src/services/rewards.service.js';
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
  const [aya, omar] = (
    added.body.students as { id: string; username: string; password: string; parentKey: string }[]
  ).map((s) => s);
  const ayaAuth = bearer((await loginAs(aya!.username, aya!.password)).token);
  const omarAuth = bearer((await loginAs(omar!.username, omar!.password)).token);
  const p = await createUser('parent', { firstName: 'Mona', lastName: 'Ben' });
  const parent = { user: p, auth: bearer((await loginAs(p.email!)).token) };
  await api().post('/api/v1/children/link').set(parent.auth).send({ key: aya!.parentKey });
  return { school, t, other, cls, aya: aya!, ayaAuth, omar: omar!, omarAuth, parent };
}

async function publishedCourse(t: Auth, classId: string) {
  const courseId = (
    await api()
      .post('/api/v1/courses')
      .set(t)
      .send({ title: 'Les fractions', subject: 'mathematics', grade: 4, classes: [classId] })
  ).body.course.id as string;
  const chapterId = (
    await api().post(`/api/v1/courses/${courseId}/chapters`).set(t).send({ title: 'Chapitre 1' })
  ).body.chapterId as string;
  const lesson = (
    await api()
      .post(`/api/v1/courses/${courseId}/lessons`)
      .set(t)
      .send({ chapterId, title: 'Moitié' })
  ).body.lesson.id as string;
  await api().patch(`/api/v1/courses/${courseId}`).set(t).send({ status: 'published' });
  return { courseId, lesson };
}

describe('badges and points', () => {
  it('counts each lesson, piece of work and good mark once, and announces new badges', async () => {
    const s = await setup();
    const me = async () => (await api().get('/api/v1/rewards/me').set(s.ayaAuth)).body.rewards;
    const start = await me();
    expect(start).toMatchObject({ points: 0, level: 1, nextLevelAt: 100, badges: [] });

    // One lesson done (twice, undone in between): 5 points once, the first badge, and a whole course.
    const { courseId, lesson } = await publishedCourse(s.t.auth, s.cls.id);
    const done = `/api/v1/courses/${courseId}/lessons/${lesson}/done`;
    expect((await api().post(done).set(s.ayaAuth)).status).toBe(200);
    await api().delete(done).set(s.ayaAuth);
    await api().post(done).set(s.ayaAuth);
    let r = await me();
    expect(r.stats).toMatchObject({ lessons: 1, coursesDone: 1 });
    expect(r.points).toBe(5);
    expect(r.badges.map((b: { code: string }) => b.code).sort()).toEqual([
      'course_done',
      'first_lesson',
    ]);

    // The student and the linked parent are told once per badge, even when synced again.
    await syncRewards(s.aya.id);
    await syncRewards(s.aya.id);
    const studentNotes = await NotificationModel.find({
      user: s.aya.id,
      type: 'badge_earned',
    }).lean();
    expect(studentNotes.map((n) => n.params.badge).sort()).toEqual(['course_done', 'first_lesson']);
    const parentNotes = await NotificationModel.find({
      user: s.parent.user._id,
      type: 'badge_earned',
    }).lean();
    expect(parentNotes).toHaveLength(2);
    expect(parentNotes[0]!.params.childName).toBe('Aya');

    // An auto-marked assignment with full marks: work + good grade + perfect.
    const asg = (
      await api()
        .post('/api/v1/assignments')
        .set(s.t.auth)
        .send({
          title: 'Calcul',
          kind: 'homework',
          subject: 'mathematics',
          grade: 4,
          classes: [s.cls.id],
        })
    ).body.assignment.id as string;
    await api()
      .put(`/api/v1/assignments/${asg}/questions`)
      .set(s.t.auth)
      .send({
        questions: [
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
        ],
      });
    await api()
      .patch(`/api/v1/assignments/${asg}`)
      .set(s.t.auth)
      .send({ status: 'published', autoRelease: true, attempts: 2 });
    for (let i = 0; i < 2; i++) {
      const a = (await api().post(`/api/v1/assignments/${asg}/attempts`).set(s.ayaAuth)).body
        .attempt;
      await api()
        .put(`/api/v1/assignments/${asg}/attempts/${a.id}/answers`)
        .set(s.ayaAuth)
        .send({ answers: { q1: { type: 'single', choice: 'b' } } });
      await api().post(`/api/v1/assignments/${asg}/attempts/${a.id}/submit`).set(s.ayaAuth);
    }
    r = await me();
    // Two attempts at the same assignment still count once.
    expect(r.stats).toMatchObject({ submissions: 1, goodGrades: 1, perfectGrades: 1 });
    expect(r.points).toBe(5 + 10 + 10 + 10);
    expect(r.badges.map((b: { code: string }) => b.code)).toEqual(
      expect.arrayContaining(['first_work', 'good_grade', 'perfect']),
    );

    // Who can see what.
    const view = (auth: Auth, path: string) => api().get(`/api/v1/rewards${path}`).set(auth);
    expect((await view(s.parent.auth, `/students/${s.aya.id}`)).body.rewards.points).toBe(35);
    expect((await view(s.parent.auth, `/students/${s.omar.id}`)).status).toBe(404);
    expect((await view(s.omarAuth, `/students/${s.aya.id}`)).status).toBe(404);
    expect((await view(s.t.auth, `/students/${s.aya.id}`)).status).toBe(200);
    expect((await view(s.other.auth, `/students/${s.aya.id}`)).status).toBe(404);
    expect((await view(s.parent.auth, '/me')).status).toBe(403);
    const board = await view(s.t.auth, `/classes/${s.cls.id}`);
    expect(
      board.body.items.map((x: { student: { firstName: string }; points: number }) => [
        x.student.firstName,
        x.points,
      ]),
    ).toEqual([
      ['Aya', 35],
      ['Omar', 0],
    ]);
    expect((await view(s.other.auth, `/classes/${s.cls.id}`)).status).toBe(404);
    expect((await view(s.ayaAuth, `/classes/${s.cls.id}`)).status).toBe(404);
    const director = bearer(
      (
        await loginAs(
          (await createUser('director', { directorProfile: { school: s.school._id } })).email!,
        )
      ).token,
    );
    expect((await view(director, `/classes/${s.cls.id}`)).status).toBe(200);

    // Badges are kept; the admin can turn the feature off.
    expect(await StudentBadgeModel.countDocuments({ student: s.aya.id })).toBeGreaterThanOrEqual(5);
    await SettingModel.create({ key: 'rewardsEnabled', value: false });
    clearSettingsCache();
    expect((await view(s.ayaAuth, '/me')).status).toBe(403);
    await SettingModel.deleteOne({ key: 'rewardsEnabled' });
    clearSettingsCache();
  });
});
