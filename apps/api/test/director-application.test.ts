import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createSchool,
  createUser,
  lastEmail,
  loginAs,
  setupDb,
  teardownDb,
} from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

type Auth = Record<string, string>;
const bearer = (token: string): Auth => ({ Authorization: `Bearer ${token}` });
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n');

async function register(schoolId: string, email: string) {
  const res = await api().post('/api/v1/auth/register/director').send({
    firstName: 'Hedi',
    lastName: 'Trabelsi',
    email,
    phone: '+21698123456',
    password: 'Director-Tunis-9',
    schoolId,
    acceptTerms: true,
  });
  expect(res.status).toBe(202);
  const token = lastEmail(email, 'verify_email').token;
  expect((await api().post('/api/v1/auth/verify-email').send({ token })).status).toBe(200);
  return bearer((await loginAs(email, 'Director-Tunis-9')).token);
}

async function uploadAll(auth: Auth) {
  for (const type of ['cin_front', 'cin_back', 'work_certificate', 'appointment_or_contract']) {
    const res = await api()
      .post('/api/v1/teacher-application/documents')
      .set(auth)
      .field('type', type)
      .attach('file', PDF, `${type}.pdf`);
    expect(res.status).toBe(201);
  }
}

describe('school director sign-up', () => {
  it('lets a director apply with documents and an admin approve them', async () => {
    const school = await createSchool();
    const sitting = await createUser('director', { directorProfile: { school: school._id } });
    const admin = await createUser('admin');
    const a = bearer((await loginAs(admin.email!)).token);
    const auth = await register(String(school._id), 'hedi@example.tn');

    // Waiting for approval: only the application.
    const me = await api().get('/api/v1/teacher-application').set(auth);
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ role: 'director', status: 'pending' });
    expect((await api().get('/api/v1/school/stats').set(auth)).body.error.code).toBe(
      'ACCOUNT_PENDING',
    );

    await uploadAll(auth);
    const sent = await api().post('/api/v1/teacher-application/submit').set(auth);
    expect(sent.status).toBe(200);
    expect(sent.body.user.applicationStatus).toBe('submitted');
    // Admins decide on directors, not the school's sitting director.
    expect(lastEmail(admin.email!, 'teacher_submitted').subject).toMatch(
      /director|مدير|directeur/i,
    );
    expect(() => lastEmail(sitting.email!, 'teacher_submitted')).toThrow();
    const notes = (await api().get('/api/v1/notifications').set(a)).body.items as {
      type: string;
      link: string;
    }[];
    expect(notes.find((n) => n.type === 'director_application')?.link).toBe('/app/directors');

    // Only admins review directors.
    const sd = bearer((await loginAs(sitting.email!)).token);
    expect((await api().get('/api/v1/directors').set(sd)).status).toBe(403);

    const list = await api().get('/api/v1/directors?status=pending').set(a);
    expect(list.body.items).toHaveLength(1);
    const id = list.body.items[0].id as string;
    expect(list.body.items[0].schoolName).toBe(school.name);
    const detail = await api().get(`/api/v1/directors/${id}`).set(a);
    expect(detail.body.documents).toHaveLength(4);
    expect(detail.body.otherActiveDirectors).toBe(1);
    const doc = detail.body.documents[0].id as string;
    const file = await api().get(`/api/v1/directors/${id}/documents/${doc}/file`).set(a);
    expect(file.status).toBe(200);

    const back = await api()
      .post(`/api/v1/directors/${id}/review`)
      .set(a)
      .send({ decision: 'request_changes', reason: 'The CIN is blurred' });
    expect(back.body.user.applicationStatus).toBe('changes_requested');
    expect((await api().post('/api/v1/teacher-application/submit').set(auth)).status).toBe(200);

    const ok = await api()
      .post(`/api/v1/directors/${id}/review`)
      .set(a)
      .send({ decision: 'approve' });
    expect(ok.body.user.status).toBe('active');
    expect(lastEmail('hedi@example.tn', 'teacher_approved').text).toMatch(
      /director|مدير|directeur/i,
    );
    const fresh = bearer((await loginAs('hedi@example.tn', 'Director-Tunis-9')).token);
    const stats = await api().get('/api/v1/school/stats').set(fresh);
    expect(stats.body.school.id).toBe(String(school._id));
  });

  it('has no application for directors an admin created', async () => {
    const school = await createSchool();
    const d = await createUser('director', { directorProfile: { school: school._id } });
    const auth = bearer((await loginAs(d.email!)).token);
    expect((await api().get('/api/v1/teacher-application').set(auth)).status).toBe(404);
  });

  it('refuses unknown schools', async () => {
    const res = await api().post('/api/v1/auth/register/director').send({
      firstName: 'Hedi',
      lastName: 'Trabelsi',
      email: 'x@example.tn',
      phone: '+21698123456',
      password: 'Director-Tunis-9',
      schoolId: '64b000000000000000000000',
      acceptTerms: true,
    });
    expect(res.status).toBe(400);
  });
});
