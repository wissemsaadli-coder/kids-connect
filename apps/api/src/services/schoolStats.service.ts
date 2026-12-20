import { Types } from 'mongoose';
import { AssignmentModel, SubmissionModel, type Assignment } from '../models/assignment.model.js';
import { ClassMemberModel, ClassModel, type Class } from '../models/class.model.js';
import { CourseModel } from '../models/course.model.js';
import { UserModel, type User } from '../models/user.model.js';
import { liveAssignmentFilter } from './assignments.service.js';

const round1 = (n: number) => Math.round(n * 10) / 10;

interface Bucket {
  /** Sum of marks out of 100, one per (assignment, student) with a published mark. */
  sum: number;
  marks: number;
  /** Students expected to hand the work in, and those who did. */
  expected: number;
  done: number;
}
const empty = (): Bucket => ({ sum: 0, marks: 0, expected: 0, done: 0 });

function view(b: Bucket) {
  return {
    average: b.marks ? round1(b.sum / b.marks) : undefined,
    completion: b.expected ? round1((b.done / b.expected) * 100) : undefined,
    marks: b.marks,
  };
}

/**
 * The numbers a school director sees: teachers, classes, pupils, work set,
 * how much of it was handed in, and the average mark (out of 100) by grade
 * and by subject. Only published marks count, as families see them.
 */
export async function schoolStats(schoolId: string) {
  const school = new Types.ObjectId(schoolId);
  const [teachers, classes] = await Promise.all([
    UserModel.find({ role: 'teacher', 'teacherProfile.school': school })
      .select('firstName lastName status teacherProfile.subjects teacherProfile.applicationStatus')
      .lean<User[]>(),
    ClassModel.find({ school, archived: false }).select('teacher grade name').lean<Class[]>(),
  ]);
  const classIds = classes.map((c) => c._id);
  const [members, assignments, courses] = await Promise.all([
    ClassMemberModel.find({ class: { $in: classIds } })
      .select('class student')
      .lean<{ class: Types.ObjectId; student: Types.ObjectId }[]>(),
    AssignmentModel.find({ school, ...liveAssignmentFilter() })
      .select('teacher subject grade classes students maxScore dueAt')
      .limit(5000)
      .lean<Assignment[]>(),
    CourseModel.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { school, status: 'published' } },
      { $group: { _id: '$teacher', count: { $sum: 1 } } },
    ]),
  ]);

  const studentsOfClass = new Map<string, Set<string>>();
  for (const m of members) {
    const k = String(m.class);
    if (!studentsOfClass.has(k)) studentsOfClass.set(k, new Set());
    studentsOfClass.get(k)!.add(String(m.student));
  }
  const pupils = new Set(members.map((m) => String(m.student)));

  // Best published mark and "handed in" per (assignment, student).
  const subs = await SubmissionModel.aggregate<{
    _id: { a: Types.ObjectId; s: Types.ObjectId };
    best?: number;
  }>([
    { $match: { assignment: { $in: assignments.map((a) => a._id) }, status: 'submitted' } },
    {
      $group: {
        _id: { a: '$assignment', s: '$student' },
        best: {
          $max: {
            $cond: [
              { $and: [{ $gt: ['$publishedAt', null] }, { $eq: ['$pending', 0] }] },
              '$score',
              null,
            ],
          },
        },
      },
    },
  ]);
  const handed = new Map<string, Map<string, number | undefined>>();
  for (const s of subs) {
    const a = String(s._id.a);
    if (!handed.has(a)) handed.set(a, new Map());
    handed.get(a)!.set(String(s._id.s), s.best ?? undefined);
  }

  const now = Date.now();
  const total = empty();
  const byGrade = new Map<number, Bucket>();
  const bySubject = new Map<string, Bucket>();
  const byTeacher = new Map<string, Bucket & { assignments: number }>();
  for (const a of assignments) {
    const targets = new Set(a.students.map(String));
    for (const c of a.classes) for (const s of studentsOfClass.get(String(c)) ?? []) targets.add(s);
    const got = handed.get(String(a._id)) ?? new Map<string, number | undefined>();
    const g = byGrade.get(a.grade) ?? empty();
    const sub = bySubject.get(a.subject) ?? empty();
    const t = byTeacher.get(String(a.teacher)) ?? { ...empty(), assignments: 0 };
    t.assignments += 1;
    // Completion counts only work whose deadline has passed (or has none).
    const closed = !a.dueAt || a.dueAt.getTime() <= now;
    for (const s of targets) {
      const mark = got.get(s);
      for (const b of [total, g, sub, t]) {
        if (closed) {
          b.expected += 1;
          if (got.has(s)) b.done += 1;
        }
        if (typeof mark === 'number' && a.maxScore) {
          b.sum += (mark / a.maxScore) * 100;
          b.marks += 1;
        }
      }
    }
    byGrade.set(a.grade, g);
    bySubject.set(a.subject, sub);
    byTeacher.set(String(a.teacher), t);
  }

  const coursesOf = new Map(courses.map((c) => [String(c._id), c.count]));
  const classesOf = new Map<string, Class[]>();
  for (const c of classes) {
    const k = String(c.teacher);
    classesOf.set(k, [...(classesOf.get(k) ?? []), c]);
  }

  return {
    totals: {
      teachers: teachers.filter((t) => t.status === 'active').length,
      pendingTeachers: teachers.filter(
        (t) => t.status === 'pending' && t.teacherProfile?.applicationStatus === 'submitted',
      ).length,
      classes: classes.length,
      students: pupils.size,
      assignments: assignments.length,
      courses: courses.reduce((n, c) => n + c.count, 0),
      ...view(total),
    },
    byGrade: [...byGrade].sort(([a], [b]) => a - b).map(([grade, b]) => ({ grade, ...view(b) })),
    bySubject: [...bySubject]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([subject, b]) => ({ subject, ...view(b) })),
    teachers: teachers
      .filter((t) => t.status === 'active' || t.status === 'suspended')
      .map((t) => {
        const id = String(t._id);
        const own = classesOf.get(id) ?? [];
        const students = new Set(
          own.flatMap((c) => [...(studentsOfClass.get(String(c._id)) ?? [])]),
        );
        const b = byTeacher.get(id);
        return {
          id,
          firstName: t.firstName,
          lastName: t.lastName,
          status: t.status,
          subjects: t.teacherProfile?.subjects ?? [],
          classes: own.length,
          students: students.size,
          courses: coursesOf.get(id) ?? 0,
          assignments: b?.assignments ?? 0,
          ...(b ? view(b) : { average: undefined, completion: undefined, marks: 0 }),
        };
      })
      .sort((a, b) => a.lastName.localeCompare(b.lastName)),
  };
}
export type SchoolStats = Awaited<ReturnType<typeof schoolStats>>;
