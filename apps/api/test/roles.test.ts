import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROLES, hasPermission } from '@kc/shared';
import { createSchool, createUser, api, loginAs, setupDb, teardownDb } from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

async function tokenFor(role: (typeof ROLES)[number], overrides: Record<string, unknown> = {}) {
  const u = await createUser(role, overrides);
  return (await loginAs((u.email ?? u.username)!)).token;
}

describe('permission matrix', () => {
  it('only admins manage settings and schools', () => {
    for (const role of ROLES) {
      expect(hasPermission(role, 'platform:settings:manage')).toBe(role === 'admin');
      expect(hasPermission(role, 'schools:manage')).toBe(role === 'admin');
    }
  });
  it('parents and teachers can create student accounts; students cannot', () => {
    expect(hasPermission('parent', 'students:create')).toBe(true);
    expect(hasPermission('teacher', 'students:create')).toBe(true);
    expect(hasPermission('student', 'students:create')).toBe(false);
  });
  it('parents can read Homes but not post', () => {
    expect(hasPermission('parent', 'homes:read')).toBe(true);
    expect(hasPermission('parent', 'homes:post')).toBe(false);
  });
});

describe('admin routes', () => {
  it('are forbidden to every non-admin role', async () => {
    const school = await createSchool();
    const tokens = [
      await tokenFor('director', { directorProfile: { school: school._id } }),
      await tokenFor('teacher', { teacherProfile: { school: school._id } }),
      await tokenFor('parent'),
      await tokenFor('student'),
    ];
    for (const token of tokens) {
      const auth = { Authorization: `Bearer ${token}` };
      expect((await api().get('/api/v1/admin/settings').set(auth)).status).toBe(403);
      expect((await api().get('/api/v1/admin/users').set(auth)).status).toBe(403);
      expect((await api().post('/api/v1/admin/schools').set(auth).send({})).status).toBe(403);
    }
  });

  it('let an admin create a school, add a director, and update settings', async () => {
    const auth = { Authorization: `Bearer ${await tokenFor('admin')}` };
    const created = await api().post('/api/v1/admin/schools').set(auth).send({
      name: 'École Ibn Khaldoun',
      type: 'public',
      governorate: 'SFA',
      delegation: 'Sfax Ville',
      code: 'SFX-12',
    });
    expect(created.status).toBe(201);
    const schoolId = created.body.school.id;

    const dup = await api().post('/api/v1/admin/schools').set(auth).send({
      name: 'Other',
      type: 'public',
      governorate: 'SFA',
      delegation: 'Sfax',
      code: 'SFX-12',
    });
    expect(dup.status).toBe(409);

    const director = await api()
      .post(`/api/v1/admin/schools/${schoolId}/directors`)
      .set(auth)
      .send({
        firstName: 'Mounir',
        lastName: 'Jaziri',
        email: 'mounir@example.tn',
        password: 'Director-Pass-5',
      });
    expect(director.status).toBe(201);
    expect(director.body.user).toMatchObject({ role: 'director', schoolId });

    const list = await api().get(`/api/v1/admin/schools/${schoolId}/directors`).set(auth);
    expect(list.body.items).toHaveLength(1);

    const patch = await api()
      .patch('/api/v1/admin/settings')
      .set(auth)
      .send({ maxParentsPerChild: 3 });
    expect(patch.status).toBe(200);
    expect(patch.body.settings.maxParentsPerChild).toBe(3);

    const unknownKey = await api()
      .patch('/api/v1/admin/settings')
      .set(auth)
      .send({ jwtSecret: 'x' });
    expect(unknownKey.status).toBe(400);

    const audit = await api().get('/api/v1/admin/audit').set(auth);
    expect(audit.body.items.map((i: { action: string }) => i.action)).toEqual(
      expect.arrayContaining(['school.created', 'director.created', 'settings.updated']),
    );
  });

  it('lets an admin update a school and ignores unknown fields', async () => {
    const auth = { Authorization: `Bearer ${await tokenFor('admin')}` };
    const school = await createSchool({ name: 'Old Name' });
    const res = await api()
      .patch(`/api/v1/admin/schools/${school._id}`)
      .set(auth)
      .send({ name: 'École Ennour', active: false, createdBy: '507f1f77bcf86cd799439011' });
    expect(res.status).toBe(200);
    expect(res.body.school).toMatchObject({ name: 'École Ennour', active: false });
    const missing = await api()
      .patch('/api/v1/admin/schools/507f1f77bcf86cd799439011')
      .set(auth)
      .send({ name: 'Nope school' });
    expect(missing.status).toBe(404);
    const badId = await api()
      .patch('/api/v1/admin/schools/not-an-id')
      .set(auth)
      .send({ name: 'Nope school' });
    expect(badId.status).toBe(400);
    // Inactive schools disappear from the public list used by teacher sign-up.
    const pub = await api().get('/api/v1/schools?q=Ennour');
    expect(pub.body.items).toHaveLength(0);
  });

  it('lists and filters users for admins', async () => {
    const auth = { Authorization: `Bearer ${await tokenFor('admin')}` };
    await createUser('parent', { firstName: 'Zeineb' });
    const res = await api().get('/api/v1/admin/users?role=parent&status=active&q=zeineb').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    const self = await api().get('/api/v1/auth/me').set(auth);
    const own = await api()
      .patch(`/api/v1/admin/users/${self.body.user.id}/status`)
      .set(auth)
      .send({ status: 'suspended' });
    expect(own.status).toBe(403);
  });

  it('suspension takes effect immediately', async () => {
    const auth = { Authorization: `Bearer ${await tokenFor('admin')}` };
    const parent = await createUser('parent');
    const { token } = await loginAs(parent.email!);
    const res = await api()
      .patch(`/api/v1/admin/users/${parent._id}/status`)
      .set(auth)
      .send({ status: 'suspended' });
    expect(res.status).toBe(200);
    expect(
      (await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(401);
  });

  it('maintenance mode blocks non-admins but not admins', async () => {
    const adminAuth = { Authorization: `Bearer ${await tokenFor('admin')}` };
    const parentAuth = { Authorization: `Bearer ${await tokenFor('parent')}` };
    await api().patch('/api/v1/admin/settings').set(adminAuth).send({ maintenanceMode: true });
    expect((await api().get('/api/v1/reference')).status).toBe(503);
    expect((await api().get('/api/v1/admin/stats').set(adminAuth)).status).toBe(200);
    expect((await api().get('/api/v1/auth/me').set(parentAuth)).status).toBe(200);
    await api().patch('/api/v1/admin/settings').set(adminAuth).send({ maintenanceMode: false });
  });
});

describe('directors and teacher review', () => {
  it('a director reviews only teachers of their own school', async () => {
    const mySchool = await createSchool();
    const otherSchool = await createSchool();
    const directorToken = await tokenFor('director', { directorProfile: { school: mySchool._id } });
    const auth = { Authorization: `Bearer ${directorToken}` };

    const mine = await createUser('teacher', {
      status: 'pending',
      teacherProfile: {
        school: mySchool._id,
        subjects: ['arabic'],
        applicationStatus: 'submitted',
      },
    });
    const theirs = await createUser('teacher', {
      status: 'pending',
      teacherProfile: { school: otherSchool._id, applicationStatus: 'submitted' },
    });

    // Even when asking for another school, the director only sees their own.
    const list = await api()
      .get(`/api/v1/teachers?status=pending&schoolId=${otherSchool._id}`)
      .set(auth);
    expect(list.status).toBe(200);
    expect(list.body.items.map((u: { id: string }) => u.id)).toEqual([String(mine._id)]);

    const foreign = await api()
      .post(`/api/v1/teachers/${theirs._id}/review`)
      .set(auth)
      .send({ decision: 'approve' });
    expect(foreign.status).toBe(404);

    const approve = await api()
      .post(`/api/v1/teachers/${mine._id}/review`)
      .set(auth)
      .send({ decision: 'approve' });
    expect(approve.status).toBe(200);
    expect(approve.body.user.status).toBe('active');
    await loginAs(mine.email!);
  });

  it('a rejection needs a reason and blocks login', async () => {
    const school = await createSchool();
    const auth = { Authorization: `Bearer ${await tokenFor('admin')}` };
    const t = await createUser('teacher', {
      status: 'pending',
      teacherProfile: { school: school._id, applicationStatus: 'submitted' },
    });
    const noReason = await api()
      .post(`/api/v1/teachers/${t._id}/review`)
      .set(auth)
      .send({ decision: 'reject' });
    expect(noReason.status).toBe(400);
    const res = await api()
      .post(`/api/v1/teachers/${t._id}/review`)
      .set(auth)
      .send({ decision: 'reject', reason: 'Work certificate is not readable' });
    expect(res.status).toBe(200);
    const login = await api()
      .post('/api/v1/auth/login')
      .send({ identifier: t.email, password: 'Correct-Horse-42' });
    expect(login.body.error.code).toBe('ACCOUNT_REJECTED');
  });

  it('teachers, parents and students cannot review teachers', async () => {
    const school = await createSchool();
    for (const role of ['teacher', 'parent', 'student'] as const) {
      const token = await tokenFor(
        role,
        role === 'teacher' ? { teacherProfile: { school: school._id } } : {},
      );
      expect(
        (await api().get('/api/v1/teachers').set('Authorization', `Bearer ${token}`)).status,
      ).toBe(403);
    }
  });
});

describe('public endpoints', () => {
  it('lists active schools with search', async () => {
    await createSchool({ name: 'École Farhat Hached', governorate: 'NAB' });
    await createSchool({ name: 'Closed School', active: false });
    const res = await api().get('/api/v1/schools?q=farhat');
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    const regex = await api().get('/api/v1/schools?q=.*');
    expect(regex.status).toBe(200);
    expect(regex.body.items).toHaveLength(0);
  });

  it('serves reference data with all 24 governorates and the subjects', async () => {
    const res = await api().get('/api/v1/reference');
    expect(res.body.governorates).toHaveLength(24);
    expect(res.body.grades).toHaveLength(6);
    expect(res.body.subjects.map((s: { code: string }) => s.code)).toContain('english');
  });

  it('health endpoints and security headers', async () => {
    const live = await api().get('/health/live');
    expect(live.status).toBe(200);
    expect((await api().get('/health/ready')).status).toBe(200);
    expect(live.headers['x-powered-by']).toBeUndefined();
    expect(live.headers['strict-transport-security']).toBeDefined();
    expect(live.headers['x-content-type-options']).toBe('nosniff');
    expect(live.headers['x-request-id']).toBeDefined();
  });

  it('returns JSON errors for unknown routes, bad JSON, and huge payloads', async () => {
    expect((await api().get('/api/v1/nope')).body.error.code).toBe('NOT_FOUND');
    const bad = await api()
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{bad');
    expect(bad.status).toBe(400);
    const big = await api()
      .post('/api/v1/auth/login')
      .send({ identifier: 'a'.repeat(200_000), password: 'x' });
    expect(big.status).toBe(413);
  });
});
