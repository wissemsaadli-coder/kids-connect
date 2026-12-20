import type { Request } from 'express';
import type { ReviewTeacherInput } from '@kc/shared';
import { AppError } from '../lib/errors.js';
import { appLink, sendEmail } from '../mail/mailer.js';
import { RefreshTokenModel } from '../models/refreshToken.model.js';
import { applicantProfile, toPublicUser, type User, type UserDoc } from '../models/user.model.js';
import { audit } from './audit.service.js';
import { markDecided } from './teacherDocuments.service.js';

/**
 * Approves, rejects or sends back a submitted teacher or director
 * application. The caller has already checked who may decide.
 */
export async function reviewApplication(
  req: Request,
  applicant: UserDoc,
  input: ReviewTeacherInput,
) {
  const profile = applicantProfile(applicant as unknown as User);
  if (!profile || applicant.status !== 'pending' || profile.applicationStatus !== 'submitted') {
    throw new AppError('CONFLICT', 'Only submitted applications can be reviewed');
  }
  if (input.decision === 'request_changes') {
    profile.applicationStatus = 'changes_requested';
    profile.changesReason = input.reason;
  } else {
    applicant.status = input.decision === 'approve' ? 'active' : 'rejected';
    profile.applicationStatus = 'decided';
    profile.rejectionReason = input.decision === 'reject' ? input.reason : undefined;
  }
  profile.reviewedBy = req.user!.id as unknown as typeof profile.reviewedBy;
  profile.reviewedAt = new Date();
  if (input.decision === 'reject') {
    applicant.tokenVersion = (applicant.tokenVersion ?? 0) + 1;
    await RefreshTokenModel.updateMany(
      { user: applicant._id, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    );
  }
  await applicant.save();
  const id = String(applicant._id);
  if (input.decision !== 'request_changes') await markDecided(id);

  const role = applicant.role === 'director' ? 'director' : 'teacher';
  const kind = {
    approve: 'teacher_approved',
    reject: 'teacher_rejected',
    request_changes: 'teacher_changes_requested',
  } as const;
  if (applicant.email) {
    await sendEmail(applicant.email, kind[input.decision], applicant.language, {
      name: applicant.firstName,
      role,
      reason: 'reason' in input ? input.reason : undefined,
      link:
        input.decision === 'reject'
          ? undefined
          : appLink(input.decision === 'approve' ? '/login' : '/app/application'),
    });
  }
  const action = {
    approve: 'approved',
    reject: 'rejected',
    request_changes: 'changes_requested',
  } as const;
  await audit(req, {
    action: `${role}.${action[input.decision]}`,
    actorId: req.user!.id,
    targetType: 'user',
    targetId: id,
  });
  return toPublicUser(applicant.toObject() as User);
}
