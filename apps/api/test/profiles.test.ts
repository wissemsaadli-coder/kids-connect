import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentSchoolYear } from '@kc/shared';
import { ImageModel } from '../src/models/image.model.js';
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
const signIn = async (id: string, pw?: string) => bearer((await loginAs(id, pw)).token);

/** A JPEG photo with camera and GPS metadata. */
async function photo(width = 800, height = 600) {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 80, b: 40 } } })
    .jpeg()
    .withExif({ IFD0: { Make: 'SecretCam', Artist: 'Hidden Name' } })
    .toBuffer();
}

async function setup() {
  const school = await createSchool();
  const teacher = await createUser('teacher', {
    firstName: 'Salma',
    teacherProfile: {
      school: school._id,
      subjects: ['arabic'],
      grades: [3],
      applicationStatus: 'decided',
    },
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
  return { school, teacher, t, cls, pupil, s: await signIn(pupil.username, pupil.password) };
}

describe('profile photos and covers', () => {
  it('re-encodes a photo without its metadata and serves it from a signed link', async () => {
    const { t } = await setup();
    const res = await api()
      .put('/api/v1/auth/me/avatar')
      .set(t)
      .attach('file', await photo(), 'me.jpg');
    expect(res.status).toBe(200);
    const url = res.body.user.avatarUrl as string;
    expect(url).toMatch(/^\/api\/v1\/media\//);
    const img = await api().get(url);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/webp');
    const meta = await sharp(img.body as Buffer).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 256, height: 256 });
    expect(meta.exif).toBeUndefined();
    expect((img.body as Buffer).includes(Buffer.from('SecretCam'))).toBe(false);

    // A new photo replaces the old one and its file.
    const files = memoryFiles.size;
    await api()
      .put('/api/v1/auth/me/avatar')
      .set(t)
      .attach('file', await photo(300, 300), 'b.jpg');
    expect(memoryFiles.size).toBe(files);
    expect(await ImageModel.countDocuments({ kind: 'avatar' })).toBe(1);

    const removed = await api().delete('/api/v1/auth/me/avatar').set(t);
    expect(removed.body.user.avatarUrl).toBeUndefined();
    expect(await ImageModel.countDocuments({ kind: 'avatar' })).toBe(0);
  });

  it('refuses files that are not pictures, and pupils', async () => {
    const { t, s } = await setup();
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const bad = await api().put('/api/v1/auth/me/avatar').set(t).attach('file', svg, 'x.png');
    expect(bad.body.error.code).toBe('FILE_INVALID');
    const truncated = (await photo()).subarray(0, 400);
    const broken = await api()
      .put('/api/v1/auth/me/avatar')
      .set(t)
      .attach('file', truncated, 'x.jpg');
    expect(broken.body.error.code).toBe('FILE_INVALID');
    const pupil = await api()
      .put('/api/v1/auth/me/avatar')
      .set(s)
      .attach('file', await photo(), 'x.jpg');
    expect(pupil.status).toBe(403);
  });

  it('gives classes and courses a wide cover, for their teacher only', async () => {
    const { t, cls, s } = await setup();
    const res = await api()
      .put(`/api/v1/classes/${cls.id}/cover`)
      .set(t)
      .attach('file', await photo(), 'c.jpg');
    expect(res.status).toBe(200);
    const meta = await sharp((await api().get(res.body.coverUrl)).body as Buffer).metadata();
    expect(meta).toMatchObject({ width: 1200, height: 400 });
    const mine = await api().get(`/api/v1/classes/${cls.id}`).set(s);
    expect(mine.body.class.coverUrl).toEqual(expect.any(String));
    const denied = await api()
      .put(`/api/v1/classes/${cls.id}/cover`)
      .set(s)
      .attach('file', await photo(), 'c.jpg');
    expect(denied.status).toBeGreaterThanOrEqual(403);

    const course = (
      await api()
        .post('/api/v1/courses')
        .set(t)
        .send({ title: 'Reading', subject: 'arabic', grade: 3, classes: [cls.id] })
    ).body.course as { id: string };
    const cover = await api()
      .put(`/api/v1/courses/${course.id}/cover`)
      .set(t)
      .attach('file', await photo(), 'k.jpg');
    expect(cover.status).toBe(200);
    expect(await ImageModel.countDocuments({ kind: 'cover' })).toBe(2);
    await api().delete(`/api/v1/courses/${course.id}`).set(t).expect(204);
    expect(await ImageModel.countDocuments({ kind: 'cover' })).toBe(1);
    await api().delete(`/api/v1/classes/${cls.id}/cover`).set(t).expect(204);
    expect(await ImageModel.countDocuments({ kind: 'cover' })).toBe(0);
  });
});

describe('teacher profile', () => {
  it('shows bio, subjects and stats to the school, pupils and their parents only', async () => {
    const { teacher, t, s, pupil, school } = await setup();
    const bio = await api()
      .patch('/api/v1/auth/me')
      .set(t)
      .send({ bio: 'I love teaching reading.' });
    expect(bio.body.user.bio).toBe('I love teaching reading.');

    const parent = await createUser('parent');
    const p = await signIn(parent.email!);
    expect((await api().patch('/api/v1/auth/me').set(p).send({ bio: 'x' })).status).toBe(400);
    await api().post('/api/v1/children/link').set(p).send({ key: pupil.parentKey });

    const url = `/api/v1/profiles/teachers/${String(teacher._id)}`;
    const forPupil = await api().get(url).set(s);
    expect(forPupil.status).toBe(200);
    expect(forPupil.body.teacher).toMatchObject({
      firstName: 'Salma',
      bio: 'I love teaching reading.',
      subjects: ['arabic'],
    });
    expect(forPupil.body.stats).toMatchObject({ classes: 1, courses: 0 });
    expect(forPupil.body.stats.pupils).toBeUndefined();
    expect((await api().get(url).set(p)).status).toBe(200);

    const director = await createUser('director', { directorProfile: { school: school._id } });
    const d = await api()
      .get(url)
      .set(await signIn(director.email!));
    expect(d.body.stats.pupils).toBe(1);

    const stranger = await createUser('parent');
    expect(
      (
        await api()
          .get(url)
          .set(await signIn(stranger.email!))
      ).status,
    ).toBe(404);
    const elsewhere = await createUser('teacher', {
      teacherProfile: { school: (await createSchool())._id, applicationStatus: 'decided' },
    });
    expect(
      (
        await api()
          .get(url)
          .set(await signIn(elsewhere.email!))
      ).status,
    ).toBe(404);
  });
});
