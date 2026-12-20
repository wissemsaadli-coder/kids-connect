import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentSchoolYear } from '@kc/shared';
import { NotificationModel } from '../src/models/notification.model.js';
import { HomeMediaModel, PostModel } from '../src/models/home.model.js';
import {
  api,
  createSchool,
  createUser,
  loginAs,
  memoryFiles,
  setupDb,
  teardownDb,
} from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

type Auth = Record<string, string>;
const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

async function teacherIn(school: { _id: unknown }, firstName: string) {
  const u = await createUser('teacher', {
    firstName,
    lastName: 'T',
    teacherProfile: { school: school._id, subjects: ['arabic'], applicationStatus: 'decided' },
  });
  return { user: u, auth: bearer((await loginAs(u.email!)).token) };
}

async function makeClass(auth: Auth, name: string) {
  return (
    await api()
      .post('/api/v1/classes')
      .set(auth)
      .send({
        name,
        grade: 3,
        subjects: ['arabic'],
        schoolYear: currentSchoolYear(),
        visibility: 'private',
        joinMode: 'request',
      })
  ).body.class as { id: string };
}

async function addStudents(auth: Auth, classId: string, names: [string, string][]) {
  const res = await api()
    .post(`/api/v1/classes/${classId}/students`)
    .set(auth)
    .send({ students: names.map(([firstName, lastName]) => ({ firstName, lastName })) });
  const list = res.body.students as {
    id: string;
    username: string;
    password: string;
    parentKey: string;
  }[];
  return Promise.all(
    list.map(async (s) => ({ ...s, auth: bearer((await loginAs(s.username, s.password)).token) })),
  );
}

async function setup() {
  const school = await createSchool();
  const t = await teacherIn(school, 'Salma');
  const other = await teacherIn(school, 'Karim');
  const cls = await makeClass(t.auth, '3A');
  const otherCls = await makeClass(other.auth, '3B');
  const [aya, omar] = await addStudents(t.auth, cls.id, [
    ['Aya', 'Bensalem'],
    ['Omar', 'Zid'],
  ]);
  const [outsider] = await addStudents(other.auth, otherCls.id, [['Lina', 'Haddad']]);
  const p = await createUser('parent', { firstName: 'Mona', lastName: 'Ben' });
  const parent = bearer((await loginAs(p.email!)).token);
  await api().post('/api/v1/children/link').set(parent).send({ key: aya!.parentKey });
  const director = bearer(
    (
      await loginAs(
        (await createUser('director', { directorProfile: { school: school._id } })).email!,
      )
    ).token,
  );
  return {
    school,
    t,
    other,
    cls,
    otherCls,
    aya: aya!,
    omar: omar!,
    outsider: outsider!,
    parent,
    director,
  };
}

describe('Homes', () => {
  it('lets the class read the wall, holds student posts for approval, and keeps parents read-only', async () => {
    const s = await setup();

    // Only teachers create Homes, and only with their own classes.
    expect(
      (
        await api()
          .post('/api/v1/homes')
          .set(s.aya.auth)
          .send({ name: 'Wall', classes: [s.cls.id] })
      ).status,
    ).toBe(403);
    expect(
      (
        await api()
          .post('/api/v1/homes')
          .set(s.t.auth)
          .send({ name: 'Wall', classes: [s.cls.id, s.otherCls.id] })
      ).status,
    ).toBe(400);
    const created = await api()
      .post('/api/v1/homes')
      .set(s.t.auth)
      .send({ name: 'Our 3A wall', classes: [s.cls.id] });
    expect(created.status).toBe(201);
    const homeId = created.body.home.id as string;

    // Who sees it.
    const list = async (auth: Auth) =>
      ((await api().get('/api/v1/homes').set(auth)).body.items as { id: string }[]).map(
        (h) => h.id,
      );
    expect(await list(s.aya.auth)).toEqual([homeId]);
    expect(await list(s.parent)).toEqual([homeId]);
    expect(await list(s.director)).toEqual([homeId]);
    expect(await list(s.outsider.auth)).toEqual([]);
    expect(await list(s.other.auth)).toEqual([]);
    expect((await api().get(`/api/v1/homes/${homeId}`).set(s.outsider.auth)).status).toBe(404);
    expect((await api().get(`/api/v1/homes/${homeId}`).set(s.other.auth)).status).toBe(404);
    const parentView = (await api().get(`/api/v1/homes/${homeId}`).set(s.parent)).body.home;
    expect(parentView).toMatchObject({
      canPost: false,
      canReact: false,
      canModerate: false,
      children: ['Aya'],
    });
    expect(parentView.students).toBeUndefined();

    // A student's post waits for the teacher, who is notified.
    const post = await api()
      .post(`/api/v1/homes/${homeId}/posts`)
      .set(s.aya.auth)
      .send({ text: 'I planted a lemon tree!' });
    expect(post.status).toBe(201);
    expect(post.body.post.status).toBe('pending');
    const postId = post.body.post.id as string;
    const note = await NotificationModel.findOne({
      user: s.t.user._id,
      type: 'post_pending',
    }).lean();
    expect(note?.params).toMatchObject({ title: 'Our 3A wall', studentName: 'Aya Bensalem' });
    expect(
      (await api().post(`/api/v1/homes/${homeId}/posts`).set(s.aya.auth).send({ text: ' ' }))
        .status,
    ).toBe(400);

    const feed = async (auth: Auth) =>
      (await api().get(`/api/v1/homes/${homeId}/posts`).set(auth)).body.items as {
        id: string;
        author: { lastName: string };
        reactions: Record<string, number>;
        myReaction?: string;
        commentCount: number;
      }[];
    expect(await feed(s.omar.auth)).toEqual([]);
    expect(await feed(s.parent)).toEqual([]);
    // Other students cannot open a pending post; the author sees it under "mine".
    expect(
      (await api().get(`/api/v1/homes/posts/${postId}/comments`).set(s.omar.auth)).status,
    ).toBe(404);
    const mine = await api().get(`/api/v1/homes/${homeId}/posts?view=mine`).set(s.aya.auth);
    expect(mine.body.items[0]).toMatchObject({ id: postId, status: 'pending', mine: true });
    expect(
      (await api().get(`/api/v1/homes/${homeId}/posts?view=pending`).set(s.aya.auth)).status,
    ).toBe(403);
    const queue = await api().get(`/api/v1/homes/${homeId}/posts?view=pending`).set(s.t.auth);
    expect(queue.body.items.map((p: { id: string }) => p.id)).toEqual([postId]);

    // Students cannot approve; the teacher approves and the student is told.
    expect(
      (
        await api()
          .post(`/api/v1/homes/posts/${postId}/decision`)
          .set(s.aya.auth)
          .send({ approve: true })
      ).status,
    ).toBe(403);
    expect(
      (
        await api()
          .post(`/api/v1/homes/posts/${postId}/decision`)
          .set(s.t.auth)
          .send({ approve: true })
      ).status,
    ).toBe(200);
    expect(
      (
        await api()
          .post(`/api/v1/homes/posts/${postId}/decision`)
          .set(s.t.auth)
          .send({ approve: true })
      ).status,
    ).toBe(409);
    expect(
      await NotificationModel.exists({
        user: s.aya.id,
        type: 'post_decided',
        'params.accepted': true,
      }),
    ).toBeTruthy();

    // Parents see the post, with the student's last name shortened; the teacher sees it in full.
    expect((await feed(s.parent))[0]!.author.lastName).toBe('B.');
    expect((await feed(s.t.auth))[0]!.author.lastName).toBe('Bensalem');

    // Reactions: one per person, can be changed or removed; parents cannot react.
    const react = (auth: Auth, type: string) =>
      api().put(`/api/v1/homes/posts/${postId}/reaction`).set(auth).send({ type });
    expect((await react(s.parent, 'love')).status).toBe(403);
    expect((await react(s.omar.auth, 'love')).status).toBe(200);
    expect((await react(s.omar.auth, 'bravo')).status).toBe(200);
    expect((await react(s.t.auth, 'bravo')).status).toBe(200);
    expect((await react(s.omar.auth, 'angry')).status).toBe(400);
    let mineView = (await feed(s.omar.auth))[0]!;
    expect(mineView.reactions).toMatchObject({ love: 0, bravo: 2 });
    expect(mineView.myReaction).toBe('bravo');
    await api().delete(`/api/v1/homes/posts/${postId}/reaction`).set(s.omar.auth);
    mineView = (await feed(s.omar.auth))[0]!;
    expect(mineView.reactions.bravo).toBe(1);
    expect(mineView.myReaction).toBeUndefined();

    // Comments go live at once and notify the author; parents cannot comment.
    const comment = (auth: Auth, text: string) =>
      api().post(`/api/v1/homes/posts/${postId}/comments`).set(auth).send({ text });
    expect((await comment(s.parent, 'Nice')).status).toBe(403);
    const c1 = await comment(s.omar.auth, 'So cool!');
    expect(c1.status).toBe(201);
    expect(c1.body.comment.status).toBe('approved');
    expect(await NotificationModel.exists({ user: s.aya.id, type: 'home_comment' })).toBeTruthy();
    expect((await feed(s.parent))[0]!.commentCount).toBe(1);
    const parentComments = await api().get(`/api/v1/homes/posts/${postId}/comments`).set(s.parent);
    expect(parentComments.body.items.map((c: { text: string }) => c.text)).toEqual(['So cool!']);

    // With comment approval on, students' comments wait and only the author and teacher see them.
    await api().patch(`/api/v1/homes/${homeId}`).set(s.t.auth).send({ commentApproval: true });
    const c2 = await comment(s.omar.auth, 'Can I see it?');
    expect(c2.body.comment.status).toBe('pending');
    expect(
      (await api().get(`/api/v1/homes/posts/${postId}/comments`).set(s.aya.auth)).body.items,
    ).toHaveLength(1);
    expect(
      (await api().get(`/api/v1/homes/${homeId}/pending-comments`).set(s.t.auth)).body.items,
    ).toHaveLength(1);
    await api()
      .post(`/api/v1/homes/comments/${c2.body.comment.id}/decision`)
      .set(s.t.auth)
      .send({ approve: true });
    expect((await feed(s.parent))[0]!.commentCount).toBe(2);

    // Only the author or a moderator deletes a comment.
    expect(
      (await api().delete(`/api/v1/homes/comments/${c1.body.comment.id}`).set(s.aya.auth)).status,
    ).toBe(403);
    expect(
      (await api().delete(`/api/v1/homes/comments/${c1.body.comment.id}`).set(s.omar.auth)).status,
    ).toBe(204);

    // Pinning is for moderators; pinned posts come first in their own list.
    expect(
      (await api().post(`/api/v1/homes/posts/${postId}/pin`).set(s.aya.auth).send({ pinned: true }))
        .status,
    ).toBe(403);
    await api().post(`/api/v1/homes/posts/${postId}/pin`).set(s.t.auth).send({ pinned: true });
    const teacherPost = await api()
      .post(`/api/v1/homes/${homeId}/posts`)
      .set(s.t.auth)
      .send({ text: 'Trip on Friday' });
    expect(teacherPost.body.post.status).toBe('approved');
    const withPin = (await api().get(`/api/v1/homes/${homeId}/posts`).set(s.omar.auth)).body;
    expect(withPin.pinned.map((p: { id: string }) => p.id)).toEqual([postId]);
    expect(withPin.items.map((p: { id: string }) => p.id)).toEqual([teacherPost.body.post.id]);

    // A muted student reads but cannot post, react or comment.
    expect(
      (
        await api()
          .post(`/api/v1/homes/${homeId}/mute`)
          .set(s.t.auth)
          .send({ student: s.outsider.id, muted: true })
      ).status,
    ).toBe(404);
    await api()
      .post(`/api/v1/homes/${homeId}/mute`)
      .set(s.t.auth)
      .send({ student: s.omar.id, muted: true });
    expect((await api().get(`/api/v1/homes/${homeId}`).set(s.omar.auth)).body.home).toMatchObject({
      muted: true,
      canPost: false,
    });
    expect(
      (await api().post(`/api/v1/homes/${homeId}/posts`).set(s.omar.auth).send({ text: 'hi' }))
        .status,
    ).toBe(403);
    expect((await react(s.omar.auth, 'like')).status).toBe(403);
    expect((await feed(s.omar.auth)).length).toBe(1);
  });

  it('accepts only real images and videos, serves them by signed link, and cleans up on delete', async () => {
    const s = await setup();
    const homeId = (
      await api()
        .post('/api/v1/homes')
        .set(s.t.auth)
        .send({ name: 'Art', classes: [s.cls.id] })
    ).body.home.id as string;
    const up = (auth: Auth, buf: Buffer, name: string) =>
      api().post(`/api/v1/homes/${homeId}/media`).set(auth).attach('file', buf, name);
    expect((await up(s.aya.auth, Buffer.from('<script>alert(1)</script>'), 'x.png')).status).toBe(
      415,
    );
    expect((await up(s.parent, PNG, 'x.png')).status).toBe(403);
    expect((await up(s.outsider.auth, PNG, 'x.png')).status).toBe(404);
    const media = await up(s.aya.auth, PNG, 'drawing.png');
    expect(media.status).toBe(201);
    const mediaId = media.body.media.id as string;

    // Someone else cannot attach another person's file.
    expect(
      (
        await api()
          .post(`/api/v1/homes/${homeId}/posts`)
          .set(s.omar.auth)
          .send({ media: [mediaId] })
      ).status,
    ).toBe(400);
    const post = await api()
      .post(`/api/v1/homes/${homeId}/posts`)
      .set(s.aya.auth)
      .send({ text: 'My drawing', media: [mediaId] });
    expect(post.status).toBe(201);
    const file = await api().get(post.body.post.media[0].url);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(memoryFiles.size).toBeGreaterThan(0);
    const stored = memoryFiles.size;

    // Reports: any reader can report; the teacher sees it and removes the post.
    await api()
      .post(`/api/v1/homes/posts/${post.body.post.id}/decision`)
      .set(s.t.auth)
      .send({ approve: true });
    const report = await api()
      .post('/api/v1/homes/reports')
      .set(s.parent)
      .send({ targetType: 'post', target: post.body.post.id, reason: 'personal_info' });
    expect(report.status).toBe(201);
    // Reporting twice is quietly accepted, and outsiders cannot report.
    expect(
      (
        await api()
          .post('/api/v1/homes/reports')
          .set(s.parent)
          .send({ targetType: 'post', target: post.body.post.id, reason: 'personal_info' })
      ).status,
    ).toBe(201);
    expect(
      (
        await api()
          .post('/api/v1/homes/reports')
          .set(s.outsider.auth)
          .send({ targetType: 'post', target: post.body.post.id, reason: 'spam' })
      ).status,
    ).toBe(404);
    expect((await api().get('/api/v1/homes/reports/open').set(s.aya.auth)).status).toBe(403);
    expect((await api().get('/api/v1/homes/reports/open').set(s.other.auth)).body.items).toEqual(
      [],
    );
    const open = await api().get('/api/v1/homes/reports/open').set(s.director);
    expect(open.body.items).toHaveLength(1);
    expect(open.body.items[0]).toMatchObject({ excerpt: 'My drawing', reason: 'personal_info' });
    const resolved = await api()
      .post(`/api/v1/homes/reports/${open.body.items[0].id}/resolve`)
      .set(s.t.auth)
      .send({ action: 'remove' });
    expect(resolved.status).toBe(200);
    expect(await PostModel.countDocuments({ home: homeId })).toBe(0);
    expect(await HomeMediaModel.countDocuments({ home: homeId })).toBe(0);
    expect(memoryFiles.size).toBe(stored - 1);
    expect((await api().get('/api/v1/homes/reports/open').set(s.t.auth)).body.items).toEqual([]);

    // Deleting the Home is for its teacher (or the admin) only.
    expect((await api().delete(`/api/v1/homes/${homeId}`).set(s.director)).status).toBe(403);
    expect((await api().delete(`/api/v1/homes/${homeId}`).set(s.t.auth)).status).toBe(204);
    expect((await api().get(`/api/v1/homes/${homeId}`).set(s.aya.auth)).status).toBe(404);
  });
});
