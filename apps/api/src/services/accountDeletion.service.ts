import { randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { AppError, notFound } from '../lib/errors.js';
import { hashPassword } from '../lib/password.js';
import { ClassMemberModel, ClassModel, JoinRequestModel } from '../models/class.model.js';
import { EmailTokenModel } from '../models/emailToken.model.js';
import { NotificationModel } from '../models/notification.model.js';
import { ParentLinkModel } from '../models/parentLink.model.js';
import { RefreshTokenModel } from '../models/refreshToken.model.js';
import { TeacherDocumentModel, type TeacherDocument } from '../models/teacherDocument.model.js';
import { UserModel, type User } from '../models/user.model.js';
import { audit } from './audit.service.js';
import { removeDocument } from './teacherDocuments.service.js';
import { removeImage } from './images.service.js';

/**
 * Erases a person's personal data at their (or the school's) request
 * (Loi organique 2004-63). The record stays, emptied, so marks, posts and
 * messages other people rely on still read "Deleted account" instead of
 * breaking. Their sign-in, links to children or parents, class places,
 * notifications and identity documents are removed.
 */
export async function deleteAccount(req: Request, id: string, opts: { self?: boolean } = {}) {
  // Admins cannot erase themselves; parents may close their own account.
  if (id === req.user!.id && !(opts.self && req.user!.role === 'parent'))
    throw new AppError('FORBIDDEN', 'You cannot delete your own account');
  const user = await UserModel.findOne({ _id: { $eq: id } }).lean<User>();
  if (!user || user.status === 'deleted') throw notFound('User');
  if (user.role === 'admin') {
    const admins = await UserModel.countDocuments({ role: 'admin', status: 'active' });
    if (user.status === 'active' && admins <= 1)
      throw new AppError('CONFLICT', 'The platform needs at least one active admin');
  }
  if (
    user.role === 'teacher' &&
    (await ClassModel.exists({ teacher: user._id, archived: false }))
  ) {
    throw new AppError('CONFLICT', 'Archive or hand over this teacher’s classes first');
  }

  await UserModel.updateOne(
    { _id: user._id },
    {
      $set: {
        status: 'deleted',
        firstName: 'Deleted',
        lastName: 'account',
        passwordHash: await hashPassword(randomBytes(32).toString('base64url')),
        passwordChangedAt: new Date(),
      },
      $unset: {
        email: 1,
        username: 1,
        phone: 1,
        avatarUrl: 1,
        emailVerifiedAt: 1,
        twoFactorEnabledAt: 1,
        twoFactorSecretEnc: 1,
        twoFactorPendingEnc: 1,
        twoFactorLastStep: 1,
        twoFactorRecovery: 1,
        notificationPrefs: 1,
        'studentProfile.birthDate': 1,
        'studentProfile.parentKeyEnc': 1,
        'studentProfile.parentKeyHash': 1,
        'teacherProfile.bio': 1,
        avatar: 1,
      },
      $inc: { tokenVersion: 1 },
    },
  );
  await removeImage(user.avatar);
  const docs = await TeacherDocumentModel.find({
    teacher: user._id,
    deletedAt: { $exists: false },
  }).lean<TeacherDocument[]>();
  for (const d of docs) await removeDocument(d);
  await Promise.all([
    RefreshTokenModel.deleteMany({ user: user._id }),
    EmailTokenModel.deleteMany({ user: user._id }),
    NotificationModel.deleteMany({ user: user._id }),
    ParentLinkModel.deleteMany({ $or: [{ parent: user._id }, { student: user._id }] }),
    ClassMemberModel.deleteMany({ student: user._id }),
    JoinRequestModel.deleteMany({ student: user._id }),
  ]);
  await audit(req, {
    action: 'user.deleted',
    actorId: req.user!.id,
    targetType: 'user',
    targetId: id,
    meta: { role: user.role },
  });
}
