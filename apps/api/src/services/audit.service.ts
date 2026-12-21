import type { Request } from 'express';
import { AuditLogModel } from '../models/auditLog.model.js';
import { logger } from '../lib/logger.js';
import { clientIp } from '../lib/http.js';

export type AuditAction =
  | 'auth.login'
  | 'auth.login_failed'
  | 'auth.locked'
  | 'auth.refresh_reuse'
  | 'auth.logout_all'
  | 'auth.2fa_setup_started'
  | 'auth.2fa_setup_failed'
  | 'auth.2fa_enabled'
  | 'auth.2fa_recovery_regenerated'
  | 'auth.2fa_disabled'
  | 'auth.2fa_reset'
  | 'auth.password_changed'
  | 'auth.email_verified'
  | 'auth.password_reset_requested'
  | 'auth.password_reset'
  | 'teacher.document_uploaded'
  | 'teacher.document_deleted'
  | 'teacher.document_viewed'
  | 'teacher.application_submitted'
  | 'teacher.changes_requested'
  | 'teacher.documents_purged'
  | 'user.registered'
  | 'teacher.approved'
  | 'teacher.rejected'
  | 'teacher.removed'
  | 'teacher.reinstated'
  | 'teacher.handed_over'
  | 'school.created'
  | 'school.updated'
  | 'director.created'
  | 'director.application_submitted'
  | 'director.approved'
  | 'director.rejected'
  | 'director.changes_requested'
  | 'user.status_changed'
  | 'user.updated'
  | 'user.deleted'
  | 'user.password_reset_sent'
  | 'subject.created'
  | 'subject.updated'
  | 'settings.updated'
  | 'settings.mail_updated'
  | 'settings.mail_tested'
  | 'class.created'
  | 'class.updated'
  | 'class.archived'
  | 'class.transferred'
  | 'class.student_added'
  | 'class.student_removed'
  | 'class.student_moved'
  | 'class.joined_with_code'
  | 'class.join_requested'
  | 'class.join_decided'
  | 'student.created'
  | 'student.password_reset'
  | 'student.parent_key_regenerated'
  | 'parent.child_linked'
  | 'parent.child_unlinked'
  | 'parent.link_failed'
  | 'attendance.saved'
  | 'course.created'
  | 'course.updated'
  | 'course.published'
  | 'course.deleted'
  | 'course.media_uploaded'
  | 'assignment.created'
  | 'assignment.updated'
  | 'assignment.published'
  | 'assignment.deleted'
  | 'assignment.media_uploaded'
  | 'assignment.submitted'
  | 'assignment.graded'
  | 'assignment.voice_comment_set'
  | 'assignment.voice_comment_removed'
  | 'assignment.results_published'
  | 'announcement.created'
  | 'announcement.deleted'
  | 'message.conversation_started'
  | 'home.created'
  | 'home.updated'
  | 'home.deleted'
  | 'home.post_decided'
  | 'home.post_removed'
  | 'home.comment_removed'
  | 'home.muted'
  | 'home.report_resolved';

interface AuditInput {
  action: AuditAction;
  actorId?: string | undefined;
  targetType?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
}

/** Writes an audit entry. Failures are logged but never break the request. */
export async function audit(req: Request | undefined, input: AuditInput) {
  try {
    await AuditLogModel.create({
      actor: input.actorId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      meta: input.meta,
      ip: req ? clientIp(req) : undefined,
      requestId: req?.id ? String(req.id) : undefined,
    });
  } catch (err) {
    logger.error({ err, action: input.action }, 'audit write failed');
  }
}
