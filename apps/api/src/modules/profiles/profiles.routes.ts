import { Router } from 'express';
import type { Types } from 'mongoose';
import { z } from 'zod';
import { objectIdSchema } from '@kc/shared';
import { notFound } from '../../lib/errors.js';
import { authenticate, type AuthUser } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { AssignmentModel } from '../../models/assignment.model.js';
import { ClassMemberModel, ClassModel } from '../../models/class.model.js';
import { CourseModel } from '../../models/course.model.js';
import { ParentLinkModel } from '../../models/parentLink.model.js';
import { SchoolModel, type School } from '../../models/school.model.js';
import { UserModel, type User } from '../../models/user.model.js';
import { liveAssignmentFilter } from '../../services/assignments.service.js';
import { imageUrl } from '../../services/images.service.js';

/**
 * Who may open a teacher's profile: people of the same school, and the
 * pupils (and their parents) of the teacher's classes.
 */
async function canSeeTeacher(u: AuthUser, teacher: User, classIds: Types.ObjectId[]) {
  const school = String(teacher.teacherProfile?.school ?? '');
  switch (u.role) {
    case 'admin':
      return true;
    case 'director':
    case 'teacher':
      return u.id === String(teacher._id) || (!!u.schoolId && u.schoolId === school);
    case 'student':
      return !!(await ClassMemberModel.exists({ class: { $in: classIds }, student: u.id }));
    case 'parent': {
      const kids = await ParentLinkModel.find({ parent: u.id }).distinct('student');
      return !!(await ClassMemberModel.exists({
        class: { $in: classIds },
        student: { $in: kids },
      }));
    }
    default:
      return false;
  }
}

export const profilesRouter = Router();
profilesRouter.use(authenticate);

profilesRouter.get(
  '/teachers/:id',
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const teacher = await UserModel.findOne({
      _id: { $eq: id },
      role: 'teacher',
      status: 'active',
    }).lean<User>();
    if (!teacher) throw notFound('Teacher');
    const tid = teacher._id;
    const classIds = await ClassModel.find({ teacher: tid, archived: false }).distinct('_id');
    if (!(await canSeeTeacher(req.user!, teacher, classIds))) throw notFound('Teacher');
    const [pupils, courses, assignments, school] = await Promise.all([
      ClassMemberModel.find({ class: { $in: classIds } }).distinct('student'),
      CourseModel.countDocuments({ teacher: tid, status: 'published' }),
      AssignmentModel.countDocuments({ teacher: tid, ...liveAssignmentFilter() }),
      SchoolModel.findById(teacher.teacherProfile?.school).select('name nameAr').lean<School>(),
    ]);
    res.json({
      teacher: {
        id: String(tid),
        firstName: teacher.firstName,
        lastName: teacher.lastName,
        avatarUrl: imageUrl(teacher.avatar),
        bio: teacher.teacherProfile?.bio ?? undefined,
        subjects: teacher.teacherProfile?.subjects ?? [],
        grades: teacher.teacherProfile?.grades ?? [],
        yearsOfExperience: teacher.teacherProfile?.yearsOfExperience ?? undefined,
        // Approved by the school's director or an admin after checking documents.
        verified:
          teacher.status === 'active' && teacher.teacherProfile?.applicationStatus === 'decided',
        school: school
          ? { id: String(school._id), name: school.name, nameAr: school.nameAr ?? undefined }
          : undefined,
        since: teacher.createdAt,
      },
      stats: {
        classes: classIds.length,
        // Pupil counts stay with staff; families see the teacher's work only.
        pupils: ['admin', 'director', 'teacher'].includes(req.user!.role)
          ? pupils.length
          : undefined,
        courses,
        assignments,
      },
    });
  },
);
