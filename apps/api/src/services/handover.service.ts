import { Types } from 'mongoose';
import { AppError, notFound } from '../lib/errors.js';
import { AssignmentModel } from '../models/assignment.model.js';
import { ClassMemberModel, ClassModel } from '../models/class.model.js';
import { CourseModel } from '../models/course.model.js';
import { HomeModel } from '../models/home.model.js';
import { UserModel } from '../models/user.model.js';
import { notify } from './notifications.service.js';

export interface HandoverResult {
  classes: number;
  courses: number;
  assignments: number;
  homes: number;
}

/** The teacher who receives classes: active, in the classes' school. */
export async function findReceivingTeacher(id: string, schoolId: string) {
  const to = await UserModel.findOne({ _id: { $eq: id }, role: 'teacher' });
  if (!to) throw notFound('Teacher not found');
  if (to.status !== 'active')
    throw new AppError('CONFLICT', 'The receiving teacher must have an active account');
  if (String(to.teacherProfile?.school) !== schoolId)
    throw new AppError('CONFLICT', 'The receiving teacher must work in the same school');
  return to;
}

/**
 * Gives classes to another teacher of the same school, with what belongs to
 * them: courses, assignments and Homes whose classes are all among those
 * handed over (or, with `everything`, all of the teacher's work, drafts
 * included). Work shared with classes the teacher keeps stays theirs.
 * Marks, submissions, attendance, messages and Home posts keep their history:
 * only the owner changes.
 */
export async function handOverClasses(opts: {
  fromId: string;
  toId: string;
  classIds: string[];
  everything?: boolean;
}): Promise<HandoverResult> {
  const from = new Types.ObjectId(opts.fromId);
  const to = new Types.ObjectId(opts.toId);
  if (from.equals(to)) throw new AppError('CONFLICT', 'Choose another teacher');
  const moving = opts.classIds.map((c) => new Types.ObjectId(c));

  // Only "all its classes are moving" items follow: an empty list means a
  // draft not tied to any class, which moves only with `everything`.
  const followFilter = () =>
    opts.everything
      ? { teacher: from }
      : { teacher: from, classes: { $ne: [], $not: { $elemMatch: { $nin: moving } } } };

  const classes = await ClassModel.updateMany(
    { _id: { $in: moving }, teacher: from },
    { $set: { teacher: to } },
  );
  const courses = await CourseModel.updateMany(followFilter(), { $set: { teacher: to } });
  // Assignments can also target single pupils: they follow when every
  // targeted class and pupil belongs to the classes that move.
  const pupils = await ClassMemberModel.distinct('student', { class: { $in: moving } });
  const assignments = await AssignmentModel.updateMany(
    opts.everything
      ? { teacher: from }
      : {
          teacher: from,
          $or: [{ classes: { $ne: [] } }, { students: { $ne: [] } }],
          classes: { $not: { $elemMatch: { $nin: moving } } },
          students: { $not: { $elemMatch: { $nin: pupils } } },
        },
    { $set: { teacher: to } },
  );
  const homes = await HomeModel.updateMany(followFilter(), { $set: { teacher: to } });

  return {
    classes: classes.modifiedCount,
    courses: courses.modifiedCount,
    assignments: assignments.modifiedCount,
    homes: homes.modifiedCount,
  };
}

/** Tells the receiving teacher which classes are now theirs. */
export async function announceHandover(
  toId: string,
  fromName: string,
  classIds: string[],
): Promise<void> {
  const names = await ClassModel.find({ _id: { $in: classIds } })
    .select('name')
    .lean();
  if (!names.length) return;
  await notify('classes_received', [
    {
      userId: toId,
      params: { title: names.map((c) => c.name).join(', '), teacherName: fromName },
      link: names.length === 1 ? `/app/classes/${String(names[0]!._id)}` : '/app/classes',
    },
  ]);
}
