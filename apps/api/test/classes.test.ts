import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentSchoolYear } from '@kc/shared';
import { UserModel } from '../src/models/user.model.js';
import { decrypt, encrypt, lookupHash } from '../src/lib/crypto.js';
import { api, createSchool, createUser, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

type Auth = Record<string, string>;
const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });

async function teacher(schoolId?: unknown) {
  const school = schoolId ? { _id: schoolId } : await createSchool();
  const t = await createUser('teacher', {
    teacherProfile: { school: school._id, subjects: ['arabic'], applicationStatus: 'decided' },
  });
  return { user: t, school, auth: bearer((await loginAs(t.email!)).token) };
}

async function asRole(role: 'parent' | 'student' | 'admin', overrides = {}) {
  const u = await createUser(role, overrides);
  return { user: u, auth: bearer((await loginAs((u.email ?? u.username)!)).token) };
}

const classBody = (over: Record<string, unknown> = {}) => ({
  name: '4ème A',
  grade: 4,
  subjects: ['arabic', 'mathematics'],
  schoolYear: currentSchoolYear(),
  visibility: 'private',
  joinMode: 'request',
  ...over,
});

async function makeClass(auth: Auth, over: Record<string, unknown> = {}) {
  const res = await api().post('/api/v1/classes').set(auth).send(classBody(over));
  expect(res.status).toBe(201);
  return res.body.class as { id: string; joinCode?: string };
}

async function addStudents(auth: Auth, classId: string, names: [string, string][]) {
  const res = await api()
    .post(`/api/v1/classes/${classId}/students`)
    .set(auth)
    .send({ students: names.map(([firstName, lastName]) => ({ firstName, lastName })) });
  expect(res.status).toBe(201);
  return res.body.students as {
    id: string;
    username: string;
    password: string;
    parentKey: string;
  }[];
}

describe('crypto helpers', () => {
  it('round-trips, detects tampering, and hashes deterministically', () => {
    const c = encrypt('7F3Q9MZ2');
    expect(c).not.toContain('7F3Q9MZ2');
    expect(decrypt(c)).toBe('7F3Q9MZ2');
    expect(encrypt('7F3Q9MZ2')).not.toBe(c);
    const parts = c.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decrypt(parts.join('.'))).toThrow();
    expect(lookupHash('A')).toBe(lookupHash('A'));
    expect(lookupHash('A')).not.toBe(lookupHash('B'));
  });
});

describe('classes', () => {
  it('lets a teacher create, list, edit and archive their own classes', async () => {
    const t = await teacher();
    const cls = await makeClass(t.auth);
    expect(cls.joinCode).toBeUndefined();

    const bad = await api()
      .post('/api/v1/classes')
      .set(t.auth)
      .send(classBody({ grade: 9, schoolYear: '2026-2030' }));
    expect(bad.status).toBe(400);

    const list = await api().get('/api/v1/classes').set(t.auth);
    expect(list.body.items.map((c: { id: string }) => c.id)).toEqual([cls.id]);

    const coded = await api()
      .patch(`/api/v1/classes/${cls.id}`)
      .set(t.auth)
      .send({ visibility: 'public', joinMode: 'code' });
    expect(coded.body.class.joinCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    const back = await api()
      .patch(`/api/v1/classes/${cls.id}`)
      .set(t.auth)
      .send({ visibility: 'private' });
    expect(back.body.class.joinCode).toBeUndefined();

    await api().post(`/api/v1/classes/${cls.id}/archive`).set(t.auth).send({ archived: true });
    expect((await api().get('/api/v1/classes').set(t.auth)).body.items).toHaveLength(0);
    expect((await api().get('/api/v1/classes?archived=true').set(t.auth)).body.items).toHaveLength(
      1,
    );
    const blocked = await api()
      .post(`/api/v1/classes/${cls.id}/students`)
      .set(t.auth)
      .send({ students: [{ firstName: 'Ali', lastName: 'Ben Ali' }] });
    expect(blocked.status).toBe(409);
  });

  it('hides other teachers’ classes and checks roles', async () => {
    const a = await teacher();
    const b = await teacher();
    const cls = await makeClass(a.auth);
    expect((await api().get(`/api/v1/classes/${cls.id}`).set(b.auth)).status).toBe(404);
    expect(
      (await api().patch(`/api/v1/classes/${cls.id}`).set(b.auth).send({ name: 'Hacked' })).status,
    ).toBe(404);
    expect((await api().get(`/api/v1/classes/${cls.id}/students`).set(b.auth)).status).toBe(404);

    const parent = await asRole('parent');
    expect((await api().get('/api/v1/classes').set(parent.auth)).status).toBe(403);
    expect((await api().post('/api/v1/classes').set(parent.auth).send(classBody())).status).toBe(
      403,
    );
    expect((await api().get(`/api/v1/classes/${cls.id}`).set(parent.auth)).status).toBe(404);

    // The director of the school can read; another school's director cannot.
    const director = await createUser('director', { directorProfile: { school: a.school._id } });
    const dAuth = bearer((await loginAs(director.email!)).token);
    expect((await api().get(`/api/v1/classes/${cls.id}/students`).set(dAuth)).status).toBe(200);
    expect(
      (await api().patch(`/api/v1/classes/${cls.id}`).set(dAuth).send({ name: 'x1' })).status,
    ).toBe(404);
    const other = await createUser('director', {
      directorProfile: { school: (await createSchool())._id },
    });
    const oAuth = bearer((await loginAs(other.email!)).token);
    expect((await api().get(`/api/v1/classes/${cls.id}`).set(oAuth)).status).toBe(404);
  });
});

describe('student accounts', () => {
  it('creates students with a username, a password and a parent key, and they can sign in', async () => {
    const t = await teacher();
    const cls = await makeClass(t.auth);
    const [ali, amira] = await addStudents(t.auth, cls.id, [
      ['Ali', 'Ben Salah'],
      ['أميرة', 'الطرابلسي'],
    ]);
    expect(ali!.username).toMatch(/^ali\.bensalah\d{2,4}$/);
    expect(amira!.username).toMatch(/^eleve\d+$/);
    expect(ali!.password).toMatch(/^[a-z]+\d{4}$/);
    expect(ali!.parentKey).toMatch(/^KC-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

    const { user } = await loginAs(ali!.username, ali!.password);
    expect(user).toMatchObject({ role: 'student', grade: 4 });

    // The key is stored encrypted, never in clear.
    const raw = await UserModel.findById(ali!.id)
      .select('+studentProfile.parentKeyEnc +studentProfile.parentKeyHash')
      .lean();
    const plain = ali!.parentKey.replace(/^KC-|-/g, '');
    expect(JSON.stringify(raw)).not.toContain(plain);

    const list = await api().get(`/api/v1/classes/${cls.id}/students`).set(t.auth);
    expect(list.body.items).toHaveLength(2);
    expect(JSON.stringify(list.body)).not.toContain('passwordHash');
  });

  it('refuses more than a class can hold and bad names', async () => {
    const t = await teacher();
    const cls = await makeClass(t.auth);
    const many = Array.from({ length: 61 }, () => ({ firstName: 'Ali', lastName: 'Ben' }));
    expect(
      (await api().post(`/api/v1/classes/${cls.id}/students`).set(t.auth).send({ students: many }))
        .status,
    ).toBe(400);
    const xss = await api()
      .post(`/api/v1/classes/${cls.id}/students`)
      .set(t.auth)
      .send({ students: [{ firstName: '<script>', lastName: 'x' }] });
    expect(xss.status).toBe(400);
  });

  it('resets a password, shows and regenerates the parent key', async () => {
    const t = await teacher();
    const cls = await makeClass(t.auth);
    const [s] = await addStudents(t.auth, cls.id, [['Sami', 'Jaziri']]);
    const session = await loginAs(s!.username, s!.password);

    const reset = await api()
      .post(`/api/v1/classes/${cls.id}/students/${s!.id}/reset-password`)
      .set(t.auth);
    expect(reset.status).toBe(200);
    expect(reset.headers['cache-control']).toBe('no-store');
    expect(reset.body.password).not.toBe(s!.password);
    expect(reset.body.parentKey).toBe(s!.parentKey);
    expect((await api().get('/api/v1/auth/me').set(bearer(session.token))).status).toBe(401);
    await loginAs(s!.username, reset.body.password);

    const key = await api()
      .get(`/api/v1/classes/${cls.id}/students/${s!.id}/parent-key`)
      .set(t.auth);
    expect(key.body.parentKey).toBe(s!.parentKey);
    const fresh = await api()
      .post(`/api/v1/classes/${cls.id}/students/${s!.id}/parent-key`)
      .set(t.auth);
    expect(fresh.body.parentKey).not.toBe(s!.parentKey);

    // Another teacher cannot touch this student through their own class.
    const other = await teacher();
    const otherCls = await makeClass(other.auth);
    expect(
      (
        await api()
          .post(`/api/v1/classes/${otherCls.id}/students/${s!.id}/reset-password`)
          .set(other.auth)
      ).status,
    ).toBe(404);
  });

  it('moves, removes and re-adds a student by username', async () => {
    const t = await teacher();
    const a = await makeClass(t.auth, { name: 'Class A' });
    const b = await makeClass(t.auth, { name: 'Class B' });
    const [s] = await addStudents(t.auth, a.id, [['Nour', 'Haddad']]);
    const move = await api()
      .post(`/api/v1/classes/${a.id}/students/${s!.id}/move`)
      .set(t.auth)
      .send({ toClassId: b.id });
    expect(move.status).toBe(200);
    expect(
      (await api().get(`/api/v1/classes/${a.id}/students`).set(t.auth)).body.items,
    ).toHaveLength(0);
    expect(
      (await api().get(`/api/v1/classes/${b.id}/students`).set(t.auth)).body.items,
    ).toHaveLength(1);

    // Moving into another teacher's class is refused.
    const other = await teacher();
    const foreign = await makeClass(other.auth);
    expect(
      (
        await api()
          .post(`/api/v1/classes/${b.id}/students/${s!.id}/move`)
          .set(t.auth)
          .send({ toClassId: foreign.id })
      ).status,
    ).toBe(404);

    expect(
      (await api().delete(`/api/v1/classes/${b.id}/students/${s!.id}`).set(t.auth)).status,
    ).toBe(204);
    const readd = await api()
      .post(`/api/v1/classes/${a.id}/members`)
      .set(t.auth)
      .send({ username: s!.username });
    expect(readd.status).toBe(201);
    const twice = await api()
      .post(`/api/v1/classes/${a.id}/members`)
      .set(t.auth)
      .send({ username: s!.username });
    expect(twice.status).toBe(409);
    const missing = await api()
      .post(`/api/v1/classes/${a.id}/members`)
      .set(t.auth)
      .send({ username: 'nobody.here' });
    expect(missing.status).toBe(404);
  });
});

describe('joining public classes', () => {
  it('lets students discover, request, and be accepted', async () => {
    const t = await teacher();
    const cls = await makeClass(t.auth, {
      visibility: 'public',
      joinMode: 'request',
      name: 'Maths club',
    });
    await makeClass(t.auth, { name: 'Private one' });
    const s = await asRole('student');

    const found = await api().get('/api/v1/classes/discover?grade=4').set(s.auth);
    expect(found.body.items.map((c: { name: string }) => c.name)).toEqual(['Maths club']);
    expect(found.body.items[0].joinCode).toBeUndefined();

    const req1 = await api()
      .post(`/api/v1/classes/${cls.id}/join-requests`)
      .set(s.auth)
      .send({ message: 'Please' });
    expect(req1.status).toBe(201);
    expect(
      (await api().post(`/api/v1/classes/${cls.id}/join-requests`).set(s.auth).send({})).status,
    ).toBe(409);
    const again = await api().get('/api/v1/classes/discover').set(s.auth);
    expect(again.body.items.find((c: { id: string }) => c.id === cls.id).myRequest).toBe('pending');

    // The student cannot see the roster before joining.
    expect((await api().get(`/api/v1/classes/${cls.id}/students`).set(s.auth)).status).toBe(404);

    const pending = await api().get(`/api/v1/classes/${cls.id}/join-requests`).set(t.auth);
    expect(pending.body.items).toHaveLength(1);
    expect(pending.body.items[0].message).toBe('Please');
    const accept = await api()
      .post(`/api/v1/classes/${cls.id}/join-requests/${pending.body.items[0].id}`)
      .set(t.auth)
      .send({ decision: 'accept' });
    expect(accept.body.status).toBe('accepted');

    const mine = await api().get('/api/v1/classes').set(s.auth);
    expect(mine.body.items.map((c: { id: string }) => c.id)).toEqual([cls.id]);
    expect((await api().get(`/api/v1/classes/${cls.id}`).set(s.auth)).body.class.access).toBe(
      'member',
    );
  });

  it('lets students join with a code, and refuses wrong codes', async () => {
    const t = await teacher();
    const cls = await makeClass(t.auth, { visibility: 'public', joinMode: 'code' });
    const s = await asRole('student');
    expect(
      (await api().post('/api/v1/classes/join').set(s.auth).send({ code: 'ZZZZZZ' })).body.error
        .code,
    ).toBe('KEY_INVALID');
    const code = cls.joinCode!.toLowerCase().replace(/(...)/, '$1-');
    const ok = await api().post('/api/v1/classes/join').set(s.auth).send({ code });
    expect(ok.status).toBe(201);
    expect(
      (await api().post('/api/v1/classes/join').set(s.auth).send({ code: cls.joinCode })).status,
    ).toBe(409);
    // Requests are only for "request" classes.
    expect(
      (await api().post(`/api/v1/classes/${cls.id}/join-requests`).set(s.auth).send({})).status,
    ).toBe(409);

    // A new code stops the old one.
    const fresh = await api().post(`/api/v1/classes/${cls.id}/join-code`).set(t.auth);
    const s2 = await asRole('student');
    expect(
      (await api().post('/api/v1/classes/join').set(s2.auth).send({ code: cls.joinCode })).status,
    ).toBe(400);
    expect(
      (await api().post('/api/v1/classes/join').set(s2.auth).send({ code: fresh.body.joinCode }))
        .status,
    ).toBe(201);
  });

  it('can reject a request with a message', async () => {
    const t = await teacher();
    const cls = await makeClass(t.auth, { visibility: 'public' });
    const s = await asRole('student');
    await api().post(`/api/v1/classes/${cls.id}/join-requests`).set(s.auth).send({});
    const [r] = (await api().get(`/api/v1/classes/${cls.id}/join-requests`).set(t.auth)).body.items;
    await api()
      .post(`/api/v1/classes/${cls.id}/join-requests/${r.id}`)
      .set(t.auth)
      .send({ decision: 'reject', message: 'This club is for 4th grade' });
    const found = await api().get('/api/v1/classes/discover').set(s.auth);
    expect(found.body.items.find((c: { id: string }) => c.id === cls.id).myRequest).toBe(
      'rejected',
    );
    expect((await api().get('/api/v1/classes').set(s.auth)).body.items).toHaveLength(0);
  });
});

describe('parents and children', () => {
  it('links a child with the key, up to two parents, and shows the child’s classes', async () => {
    const t = await teacher();
    const cls = await makeClass(t.auth);
    const [s] = await addStudents(t.auth, cls.id, [['Yasmine', 'Gharbi']]);
    const mum = await asRole('parent');
    const dad = await asRole('parent');
    const third = await asRole('parent');

    const lower = s!.parentKey.toLowerCase().replace(/-/g, ' ');
    const link = await api().post('/api/v1/children/link').set(mum.auth).send({ key: lower });
    expect(link.status).toBe(201);
    expect(
      (await api().post('/api/v1/children/link').set(mum.auth).send({ key: s!.parentKey })).status,
    ).toBe(409);
    expect(
      (await api().post('/api/v1/children/link').set(dad.auth).send({ key: s!.parentKey })).status,
    ).toBe(201);
    const full = await api()
      .post('/api/v1/children/link')
      .set(third.auth)
      .send({ key: s!.parentKey });
    expect(full.body.error.code).toBe('PARENT_LIMIT_REACHED');

    const detail = await api().get(`/api/v1/children/${s!.id}`).set(mum.auth);
    expect(detail.status).toBe(200);
    expect(detail.body.parentKey).toBe(s!.parentKey);
    expect(detail.body.parents).toHaveLength(2);
    expect(detail.body.classes.map((c: { name: string }) => c.name)).toEqual(['4ème A']);
    expect((await api().get(`/api/v1/children/${s!.id}`).set(third.auth)).status).toBe(404);

    // Unlinking frees a place.
    expect((await api().delete(`/api/v1/children/${s!.id}`).set(dad.auth)).status).toBe(204);
    expect(
      (await api().post('/api/v1/children/link').set(third.auth).send({ key: s!.parentKey }))
        .status,
    ).toBe(201);
  });

  it('stops working with an old key after regeneration, but keeps existing links', async () => {
    const t = await teacher();
    const cls = await makeClass(t.auth);
    const [s] = await addStudents(t.auth, cls.id, [['Omar', 'Mansour']]);
    const mum = await asRole('parent');
    await api().post('/api/v1/children/link').set(mum.auth).send({ key: s!.parentKey });
    await api().post(`/api/v1/classes/${cls.id}/students/${s!.id}/parent-key`).set(t.auth);
    const dad = await asRole('parent');
    expect(
      (await api().post('/api/v1/children/link').set(dad.auth).send({ key: s!.parentKey })).body
        .error.code,
    ).toBe('KEY_INVALID');
    expect((await api().get('/api/v1/children').set(mum.auth)).body.items).toHaveLength(1);
  });

  it('lets a parent create a child account and manage it', async () => {
    const mum = await asRole('parent');
    const res = await api()
      .post('/api/v1/children')
      .set(mum.auth)
      .send({ firstName: 'Lina', lastName: 'Ayari', grade: 2 });
    expect(res.status).toBe(201);
    const child = res.body.child;
    await loginAs(child.username, child.password);

    const list = await api().get('/api/v1/children').set(mum.auth);
    expect(list.body.items).toMatchObject([{ id: child.id, grade: 2, classCount: 0 }]);

    const reset = await api().post(`/api/v1/children/${child.id}/reset-password`).set(mum.auth);
    await loginAs(child.username, reset.body.password);

    // A teacher can then add the child to a class by username.
    const t = await teacher();
    const cls = await makeClass(t.auth);
    expect(
      (
        await api()
          .post(`/api/v1/classes/${cls.id}/members`)
          .set(t.auth)
          .send({ username: child.username })
      ).status,
    ).toBe(201);
    expect((await api().get('/api/v1/children').set(mum.auth)).body.items[0].classCount).toBe(1);

    const stranger = await asRole('parent');
    expect(
      (await api().post(`/api/v1/children/${child.id}/reset-password`).set(stranger.auth)).status,
    ).toBe(404);
    const teacherTry = await api().get('/api/v1/children').set(t.auth);
    expect(teacherTry.status).toBe(403);
  });

  it('limits wrong key attempts per parent', async () => {
    const mum = await asRole('parent');
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      const r = await api()
        .post('/api/v1/children/link')
        .set(mum.auth)
        .set('x-test-rate-limit', 'on')
        .send({ key: 'KC-AAAA-AAAA' });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });

  it('limits wrong class code attempts per student', async () => {
    const kid = await asRole('student');
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1) {
      const r = await api()
        .post('/api/v1/classes/join')
        .set(kid.auth)
        .set('x-test-rate-limit', 'on')
        .send({ code: 'ZZZZZZ' });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 20).every((s) => s === 400)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('attendance', () => {
  it('records attendance for class members only and shows absences to parents', async () => {
    const t = await teacher();
    const cls = await makeClass(t.auth);
    const [a, b] = await addStudents(t.auth, cls.id, [
      ['Aya', 'Saidi'],
      ['Badr', 'Riahi'],
    ]);
    const outsider = await createUser('student');
    const date = new Date().toISOString().slice(0, 10);
    const save = await api()
      .put(`/api/v1/classes/${cls.id}/attendance`)
      .set(t.auth)
      .send({
        date,
        records: [
          { student: a!.id, status: 'present' },
          { student: b!.id, status: 'absent' },
          { student: String(outsider._id), status: 'absent' },
        ],
      });
    expect(save.status).toBe(200);
    expect(save.body.records).toHaveLength(2);

    const future = await api()
      .put(`/api/v1/classes/${cls.id}/attendance`)
      .set(t.auth)
      .send({ date: '2999-01-01', records: [] });
    expect(future.status).toBe(400);

    const read = await api().get(`/api/v1/classes/${cls.id}/attendance?date=${date}`).set(t.auth);
    expect(read.body).toMatchObject({ saved: true });

    const parent = await asRole('parent');
    await api().post('/api/v1/children/link').set(parent.auth).send({ key: b!.parentKey });
    const detail = await api().get(`/api/v1/children/${b!.id}`).set(parent.auth);
    expect(detail.body.attendance).toEqual([{ date, status: 'absent', className: '4ème A' }]);
  });
});
