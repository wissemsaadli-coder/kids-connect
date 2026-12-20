import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  DOCUMENT_MAX_BYTES,
  missingDocumentGroups,
  objectIdSchema,
  uploadDocumentSchema,
  type TeacherDocumentType,
} from '@kc/shared';
import { authenticateApplicant, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { AppError, notFound } from '../../lib/errors.js';
import { appLink, sendEmail } from '../../mail/mailer.js';
import { SchoolModel, type School } from '../../models/school.model.js';
import {
  TeacherDocumentModel,
  toPublicDocument,
  type TeacherDocument,
} from '../../models/teacherDocument.model.js';
import { UserModel, applicantProfile, toPublicUser, type User } from '../../models/user.model.js';
import { notify } from '../../services/notifications.service.js';
import { audit } from '../../services/audit.service.js';
import {
  listDocuments,
  removeDocument,
  sendDocument,
  storeDocument,
} from '../../services/teacherDocuments.service.js';

/** Files are kept in memory (max 10 MB, one file) and checked before storage. */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: DOCUMENT_MAX_BYTES, files: 1, fields: 5, parts: 6 },
});

const docParams = z.object({ id: objectIdSchema });

/** Teachers and school directors who asked for an account. */
async function loadContext(userId: string) {
  const user = await UserModel.findById(userId).lean<User>();
  const profile = user && applicantProfile(user);
  // Directors an admin created have no application.
  if (!user || !profile?.applicationStatus) throw notFound('Application');
  const school = await SchoolModel.findById(profile.school).lean<School>();
  const docs = await listDocuments(userId);
  return { user, school, docs };
}

function editable(user: User) {
  return (
    user.status === 'pending' &&
    ['draft', 'changes_requested'].includes(applicantProfile(user)?.applicationStatus ?? 'draft')
  );
}

function assertEditable(user: User) {
  if (!editable(user))
    throw new AppError('APPLICATION_LOCKED', 'This application can no longer be changed');
}

function summary(user: User, school: School | null, docs: TeacherDocument[]) {
  const live = docs.filter((d) => !d.deletedAt);
  return {
    user: toPublicUser(user),
    school: school
      ? { id: String(school._id), name: school.name, nameAr: school.nameAr, type: school.type }
      : null,
    documents: live.map(toPublicDocument),
    missing: missingDocumentGroups(
      school?.type ?? 'public',
      live.map((d) => d.type),
    ),
    editable: editable(user),
  };
}

export const teacherApplicationRouter = Router();
teacherApplicationRouter.use(authenticateApplicant, requireRole('teacher', 'director'));

teacherApplicationRouter.get('/', async (req, res) => {
  const { user, school, docs } = await loadContext(req.user!.id);
  res.json(summary(user, school, docs));
});

teacherApplicationRouter.post(
  '/documents',
  upload.single('file'),
  validate({ body: uploadDocumentSchema }),
  async (req, res) => {
    const { user } = await loadContext(req.user!.id);
    assertEditable(user);
    if (!req.file)
      throw new AppError('VALIDATION_FAILED', 'No file', [{ path: 'file', message: 'Required' }]);
    const { type } = req.valid.body as { type: TeacherDocumentType };
    const doc = await storeDocument(req, req.user!.id, type, req.file);
    res.status(201).json({ document: toPublicDocument(doc) });
  },
);

teacherApplicationRouter.delete(
  '/documents/:id',
  validate({ params: docParams }),
  async (req, res) => {
    const { user } = await loadContext(req.user!.id);
    assertEditable(user);
    const { id } = req.valid.params as { id: string };
    const doc = await TeacherDocumentModel.findOne({
      _id: { $eq: id },
      teacher: req.user!.id,
    }).lean<TeacherDocument>();
    if (!doc) throw notFound('Document');
    await removeDocument(doc);
    await audit(req, {
      action: 'teacher.document_deleted',
      actorId: req.user!.id,
      targetType: 'teacherDocument',
      targetId: id,
    });
    res.status(204).end();
  },
);

teacherApplicationRouter.get(
  '/documents/:id/file',
  validate({ params: docParams }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    await sendDocument(req, res, req.user!.id, id);
  },
);

/** Locks the application and notifies the school's directors (or admins if the school has none). */
teacherApplicationRouter.post('/submit', async (req, res) => {
  const { user, school, docs } = await loadContext(req.user!.id);
  assertEditable(user);
  const missing = missingDocumentGroups(
    school?.type ?? 'public',
    docs.filter((d) => !d.deletedAt).map((d) => d.type),
  );
  if (missing.length)
    throw new AppError('APPLICATION_INCOMPLETE', 'Some required documents are missing', {
      missing,
    });

  const director = user.role === 'director';
  const key = director ? 'directorProfile' : 'teacherProfile';
  const updated = await UserModel.findOneAndUpdate(
    {
      _id: user._id,
      status: 'pending',
      [`${key}.applicationStatus`]: { $in: ['draft', 'changes_requested'] },
    },
    {
      $set: {
        [`${key}.applicationStatus`]: 'submitted',
        [`${key}.submittedAt`]: new Date(),
      },
      $unset: { [`${key}.changesReason`]: 1 },
    },
    { returnDocument: 'after' },
  ).lean<User>();
  if (!updated)
    throw new AppError('APPLICATION_LOCKED', 'This application can no longer be changed');

  // Admins decide on directors; a school's director (or else an admin) on teachers.
  let reviewers = director
    ? []
    : await UserModel.find({
        role: 'director',
        status: 'active',
        'directorProfile.school': user.teacherProfile!.school,
      }).lean<User[]>();
  if (!reviewers.length)
    reviewers = await UserModel.find({ role: 'admin', status: 'active' }).lean<User[]>();
  const link = director ? '/app/directors' : '/app/teachers';
  const applicantName = `${user.firstName} ${user.lastName}`;
  for (const r of reviewers) {
    if (r.email) {
      await sendEmail(r.email, 'teacher_submitted', r.language, {
        name: r.firstName,
        teacherName: applicantName,
        role: user.role === 'director' ? 'director' : 'teacher',
        link: appLink(link),
      });
    }
  }
  await notify(
    director ? 'director_application' : 'teacher_application',
    reviewers.map((r) => ({
      userId: String(r._id),
      params: { teacherName: applicantName },
      link,
    })),
  );
  await audit(req, {
    action: director ? 'director.application_submitted' : 'teacher.application_submitted',
    actorId: req.user!.id,
    targetType: 'user',
    targetId: req.user!.id,
  });
  res.json(summary(updated, school, docs));
});
