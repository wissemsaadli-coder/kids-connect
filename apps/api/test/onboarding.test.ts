import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TeacherDocumentModel } from '../src/models/teacherDocument.model.js';
import { UserModel } from '../src/models/user.model.js';
import { runMigrations } from '../src/services/migrations.js';
import { purgeExpiredDocuments } from '../src/services/teacherDocuments.service.js';
import {
  api,
  createSchool,
  createUser,
  lastEmail,
  loginAs,
  memoryFiles,
  PASSWORD,
  setupDb,
  teardownDb,
} from './helpers.js';

beforeAll(setupDb);
afterAll(teardownDb);

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

async function pendingTeacher(schoolType: 'public' | 'private' = 'public') {
  const school = await createSchool({ type: schoolType });
  const teacher = await createUser('teacher', {
    status: 'pending',
    teacherProfile: { school: school._id, subjects: ['arabic'], applicationStatus: 'draft' },
  });
  const { token } = await loginAs(teacher.email!);
  return { school, teacher, auth: { Authorization: `Bearer ${token}` } };
}

function upload(auth: Record<string, string>, type: string, file = PDF, name = 'doc.pdf') {
  return api()
    .post('/api/v1/teacher-application/documents')
    .set(auth)
    .field('type', type)
    .attach('file', file, name);
}

async function uploadRequired(auth: Record<string, string>) {
  for (const type of ['cin_front', 'cin_back', 'work_certificate', 'payslip']) {
    const res = await upload(auth, type, type === 'cin_front' ? PNG : PDF, `${type}.bin`);
    expect(res.status).toBe(201);
  }
}

describe('e-mail verification', () => {
  it('resends a link only to unverified accounts, and a used link fails', async () => {
    const res = await api().post('/api/v1/auth/register/parent').send({
      firstName: 'Leila',
      lastName: 'Ben Ali',
      email: 'leila@example.tn',
      password: 'Parent-Tunis-7',
      acceptTerms: true,
    });
    expect(res.status).toBe(202);
    const first = lastEmail('leila@example.tn', 'verify_email').token;

    const again = await api()
      .post('/api/v1/auth/resend-verification')
      .send({ email: 'leila@example.tn' });
    expect(again.status).toBe(202);
    const second = lastEmail('leila@example.tn', 'verify_email').token;
    expect(second).not.toBe(first);

    // The new link replaces the old one.
    const old = await api().post('/api/v1/auth/verify-email').send({ token: first });
    expect(old.body.error.code).toBe('TOKEN_INVALID');
    expect((await api().post('/api/v1/auth/verify-email').send({ token: second })).status).toBe(
      200,
    );

    // Verified and unknown addresses get the same answer and no e-mail.
    const before = lastEmail('leila@example.tn').token;
    for (const email of ['leila@example.tn', 'nobody@example.tn']) {
      const r = await api().post('/api/v1/auth/resend-verification').send({ email });
      expect(r.status).toBe(202);
    }
    expect(lastEmail('leila@example.tn').token).toBe(before);
    expect(() => lastEmail('nobody@example.tn')).toThrow();
  });

  it('rejects malformed tokens before touching the database', async () => {
    const res = await api().post('/api/v1/auth/verify-email').send({ token: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('password reset', () => {
  it('resets the password, ends every session, and works once', async () => {
    const parent = await createUser('parent', { failedLoginCount: 4 });
    const session = await loginAs(parent.email!);

    const ask = await api().post('/api/v1/auth/forgot-password').send({ email: parent.email });
    expect(ask.status).toBe(202);
    const { token, link } = lastEmail(parent.email!, 'reset_password');
    expect(link).toContain('/reset-password#token=');

    const weak = await api().post('/api/v1/auth/reset-password').send({ token, password: 'short' });
    expect(weak.status).toBe(400);

    const reset = await api()
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'Brand-New-Pass-5' });
    expect(reset.status).toBe(200);

    const reused = await api()
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'Another-Pass-55' });
    expect(reused.body.error.code).toBe('TOKEN_INVALID');

    // The old access token and refresh cookie no longer work.
    const me = await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${session.token}`);
    expect(me.status).toBe(401);
    const refresh = await api().post('/api/v1/auth/refresh').set('Cookie', session.cookie);
    expect(refresh.status).toBe(401);

    await expect(loginAs(parent.email!)).rejects.toThrow();
    await loginAs(parent.email!, 'Brand-New-Pass-5');
  });

  it('answers the same for unknown addresses and sends nothing', async () => {
    const res = await api()
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'ghost@example.tn' });
    expect(res.status).toBe(202);
    expect(() => lastEmail('ghost@example.tn')).toThrow();
  });

  it('limits e-mail requests per address', async () => {
    const parent = await createUser('parent');
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const r = await api()
        .post('/api/v1/auth/forgot-password')
        .set('x-test-rate-limit', 'on')
        .send({ email: parent.email });
      statuses.push(r.status);
    }
    expect(statuses.slice(0, 5).every((s) => s === 202)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('teacher application', () => {
  it('accepts real PDFs and images and refuses disguised files', async () => {
    const { auth } = await pendingTeacher();
    const pdf = await upload(auth, 'cin_front');
    expect(pdf.status).toBe(201);
    expect(pdf.body.document).toMatchObject({ type: 'cin_front', mimeType: 'application/pdf' });

    const png = await upload(auth, 'cin_back', PNG, '../../etc/passwd.png');
    expect(png.status).toBe(201);
    expect(png.body.document.mimeType).toBe('image/png');
    expect(png.body.document.originalName).toBe('passwd.png');

    const fake = await upload(auth, 'payslip', Buffer.from('<script>alert(1)</script>'), 'x.pdf');
    expect(fake.status).toBe(415);
    expect(fake.body.error.code).toBe('FILE_INVALID');

    const badType = await upload(auth, 'passport');
    expect(badType.status).toBe(400);

    const missingFile = await api()
      .post('/api/v1/teacher-application/documents')
      .set(auth)
      .field('type', 'payslip');
    expect(missingFile.status).toBe(400);

    const big = await upload(auth, 'payslip', Buffer.concat([PDF, Buffer.alloc(11 * 1024 * 1024)]));
    expect(big.status).toBe(413);
  });

  it('replaces a document of the same type and deletes the old file', async () => {
    const { auth } = await pendingTeacher();
    const first = await upload(auth, 'work_certificate');
    const sizeBefore = memoryFiles.size;
    const second = await upload(auth, 'work_certificate', PNG);
    expect(memoryFiles.size).toBe(sizeBefore);
    const summary = await api().get('/api/v1/teacher-application').set(auth);
    const ids = summary.body.documents.map((d: { id: string }) => d.id);
    expect(ids).toContain(second.body.document.id);
    expect(ids).not.toContain(first.body.document.id);
  });

  it('lets the teacher view and delete their own documents only', async () => {
    const a = await pendingTeacher();
    const b = await pendingTeacher();
    const doc = (await upload(a.auth, 'cin_front')).body.document;

    const view = await api()
      .get(`/api/v1/teacher-application/documents/${doc.id}/file`)
      .set(a.auth);
    expect(view.status).toBe(200);
    expect(view.headers['content-type']).toBe('application/pdf');
    expect(view.headers['cache-control']).toBe('no-store');
    expect(view.headers['x-content-type-options']).toBe('nosniff');
    expect(view.headers['content-security-policy']).toContain('sandbox');

    expect(
      (await api().get(`/api/v1/teacher-application/documents/${doc.id}/file`).set(b.auth)).status,
    ).toBe(404);
    expect(
      (await api().delete(`/api/v1/teacher-application/documents/${doc.id}`).set(b.auth)).status,
    ).toBe(404);
    expect(
      (await api().delete(`/api/v1/teacher-application/documents/${doc.id}`).set(a.auth)).status,
    ).toBe(204);
    expect(
      (await api().get(`/api/v1/teacher-application/documents/${doc.id}/file`).set(a.auth)).status,
    ).toBe(404);
  });

  it('needs every required document, then locks and notifies the director', async () => {
    const { school, teacher, auth } = await pendingTeacher('private');
    const director = await createUser('director', { directorProfile: { school: school._id } });

    const empty = await api().post('/api/v1/teacher-application/submit').set(auth);
    expect(empty.status).toBe(422);
    expect(empty.body.error.code).toBe('APPLICATION_INCOMPLETE');

    await uploadRequired(auth);
    const stillMissing = await api().post('/api/v1/teacher-application/submit').set(auth);
    expect(stillMissing.status).toBe(422);
    expect(stillMissing.body.error.details.missing).toEqual([['private_school_certificate']]);

    await upload(auth, 'private_school_certificate');
    const submit = await api().post('/api/v1/teacher-application/submit').set(auth);
    expect(submit.status).toBe(200);
    expect(submit.body.user.applicationStatus).toBe('submitted');
    expect(submit.body.editable).toBe(false);
    expect(lastEmail(director.email!, 'teacher_submitted').text).toContain(teacher.firstName);

    expect((await upload(auth, 'diploma')).status).toBe(409);
    expect((await api().post('/api/v1/teacher-application/submit').set(auth)).status).toBe(409);
  });

  it('notifies admins when the school has no director', async () => {
    const admin = await createUser('admin');
    const { auth } = await pendingTeacher();
    await uploadRequired(auth);
    expect((await api().post('/api/v1/teacher-application/submit').set(auth)).status).toBe(200);
    expect(lastEmail(admin.email!, 'teacher_submitted')).toBeTruthy();
  });

  it('keeps pending teachers out of everything but their application', async () => {
    const { auth } = await pendingTeacher();
    expect((await api().get('/api/v1/teachers').set(auth)).status).toBe(403);
    expect((await api().get('/api/v1/admin/stats').set(auth)).status).toBe(403);
    expect((await api().get('/api/v1/auth/me').set(auth)).status).toBe(200);

    const parent = await createUser('parent');
    const { token } = await loginAs(parent.email!);
    const res = await api()
      .get('/api/v1/teacher-application')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });
});

describe('reviewing applications', () => {
  async function submitted() {
    const ctx = await pendingTeacher();
    await uploadRequired(ctx.auth);
    await api().post('/api/v1/teacher-application/submit').set(ctx.auth);
    const director = await createUser('director', { directorProfile: { school: ctx.school._id } });
    const { token } = await loginAs(director.email!);
    return { ...ctx, director, dAuth: { Authorization: `Bearer ${token}` } };
  }

  it('shows only submitted applications, with documents, inside the school', async () => {
    const draft = await pendingTeacher();
    const s = await submitted();
    await UserModel.updateOne(
      { _id: draft.teacher._id },
      { $set: { 'teacherProfile.school': s.school._id } },
    );

    const list = await api().get('/api/v1/teachers?status=pending').set(s.dAuth);
    expect(list.body.items.map((u: { id: string }) => u.id)).toEqual([String(s.teacher._id)]);

    const detail = await api().get(`/api/v1/teachers/${s.teacher._id}`).set(s.dAuth);
    expect(detail.status).toBe(200);
    expect(detail.body.documents).toHaveLength(4);
    const docId = detail.body.documents[0].id;
    const file = await api()
      .get(`/api/v1/teachers/${s.teacher._id}/documents/${docId}/file`)
      .set(s.dAuth);
    expect(file.status).toBe(200);

    const other = await submitted();
    expect((await api().get(`/api/v1/teachers/${other.teacher._id}`).set(s.dAuth)).status).toBe(
      404,
    );
    expect(
      (
        await api()
          .get(`/api/v1/teachers/${other.teacher._id}/documents/${docId}/file`)
          .set(s.dAuth)
      ).status,
    ).toBe(404);
  });

  it('can ask for changes, which reopens the application', async () => {
    const s = await submitted();
    const res = await api()
      .post(`/api/v1/teachers/${s.teacher._id}/review`)
      .set(s.dAuth)
      .send({ decision: 'request_changes', reason: 'The payslip is cut off' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      status: 'pending',
      applicationStatus: 'changes_requested',
      changesReason: 'The payslip is cut off',
    });
    const mail = lastEmail(s.teacher.email!, 'teacher_changes_requested');
    expect(mail.text).toContain('The payslip is cut off');

    // A second review must wait for the teacher to submit again.
    const early = await api()
      .post(`/api/v1/teachers/${s.teacher._id}/review`)
      .set(s.dAuth)
      .send({ decision: 'approve' });
    expect(early.status).toBe(409);

    const summary = await api().get('/api/v1/teacher-application').set(s.auth);
    expect(summary.body.editable).toBe(true);
    expect((await upload(s.auth, 'payslip', PNG)).status).toBe(201);
    const again = await api().post('/api/v1/teacher-application/submit').set(s.auth);
    expect(again.body.user.applicationStatus).toBe('submitted');
    expect(again.body.user.changesReason).toBeUndefined();
  });

  it('approves, e-mails the teacher, and starts the document retention clock', async () => {
    const s = await submitted();
    const res = await api()
      .post(`/api/v1/teachers/${s.teacher._id}/review`)
      .set(s.dAuth)
      .send({ decision: 'approve' });
    expect(res.status).toBe(200);
    expect(lastEmail(s.teacher.email!, 'teacher_approved')).toBeTruthy();
    const docs = await TeacherDocumentModel.find({ teacher: s.teacher._id }).lean();
    expect(docs.every((d) => d.decidedAt)).toBe(true);

    // The approved teacher now reaches normal routes, and the application is closed.
    const { token } = await loginAs(s.teacher.email!, PASSWORD);
    const app = await api()
      .get('/api/v1/teacher-application')
      .set('Authorization', `Bearer ${token}`);
    expect(app.body.editable).toBe(false);
  });

  it('rejects with a reason and e-mails it', async () => {
    const s = await submitted();
    const res = await api()
      .post(`/api/v1/teachers/${s.teacher._id}/review`)
      .set(s.dAuth)
      .send({ decision: 'reject', reason: 'Not a teacher at this school' });
    expect(res.status).toBe(200);
    expect(lastEmail(s.teacher.email!, 'teacher_rejected').text).toContain(
      'Not a teacher at this school',
    );
    expect((await api().get('/api/v1/teacher-application').set(s.auth)).status).toBe(401);
  });
});

describe('document retention', () => {
  it('deletes files after the retention period and keeps the record', async () => {
    const ctx = await pendingTeacher();
    const doc = (await upload(ctx.auth, 'cin_front')).body.document;
    const kept = (await upload(ctx.auth, 'cin_back')).body.document;
    const old = new Date(Date.now() - 100 * 86_400_000);
    await TeacherDocumentModel.updateOne({ _id: doc.id }, { $set: { decidedAt: old } });
    const row = await TeacherDocumentModel.findById(doc.id).lean();

    expect(await purgeExpiredDocuments()).toBe(1);
    expect(memoryFiles.has(row!.storageKey)).toBe(false);
    const after = await TeacherDocumentModel.findById(doc.id).lean();
    expect(after?.deletedAt).toBeInstanceOf(Date);
    expect((await TeacherDocumentModel.findById(kept.id).lean())?.deletedAt).toBeUndefined();
    expect(await purgeExpiredDocuments()).toBe(0);
  });
});

describe('migrations', () => {
  it('treats accounts from before e-mail verification as verified, but not new sign-ups', async () => {
    const legacy = await createUser('parent');
    await UserModel.collection.updateOne({ _id: legacy._id }, { $unset: { emailVerifiedAt: '' } });
    const fresh = await createUser('parent', { emailVerifiedAt: null });
    const student = await createUser('student');

    await runMigrations();
    await runMigrations(); // idempotent

    expect((await UserModel.findById(legacy._id).lean())?.emailVerifiedAt).toBeInstanceOf(Date);
    expect((await UserModel.findById(fresh._id).lean())?.emailVerifiedAt).toBeNull();
    expect((await UserModel.findById(student._id).lean())?.emailVerifiedAt).toBeUndefined();
    await loginAs(legacy.email!);
  });
});
