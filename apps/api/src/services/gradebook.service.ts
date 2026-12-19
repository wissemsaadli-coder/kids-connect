import { Types } from 'mongoose';
import {
  AssignmentModel,
  SubmissionModel,
  isAssignmentLive,
  type Assignment,
  type Submission,
} from '../models/assignment.model.js';
import { ClassMemberModel } from '../models/class.model.js';
import type { User } from '../models/user.model.js';
import { liveAssignmentFilter, teacherNames } from './assignments.service.js';

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface Cell {
  score: number;
  max: number;
  published: boolean;
  late: boolean;
}

/** The attempt that counts: best fully graded one (only published ones for families). */
function countedAttempt(subs: Submission[], forTeacher: boolean) {
  return subs
    .filter(
      (s) =>
        s.status === 'submitted' &&
        (s.pending ?? 0) === 0 &&
        typeof s.score === 'number' &&
        (forTeacher || s.publishedAt),
    )
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
}

/** Mean of marks brought to the same scale (each assignment weighs the same). */
function average(cells: Cell[], scale: number) {
  if (!cells.length) return undefined;
  return round2(cells.reduce((n, c) => n + (c.score / c.max) * scale, 0) / cells.length);
}

function bySubject(cells: { subject: string; cell: Cell }[], scale: number) {
  const groups = new Map<string, Cell[]>();
  for (const { subject, cell } of cells)
    groups.set(subject, [...(groups.get(subject) ?? []), cell]);
  return Object.fromEntries([...groups].map(([s, cs]) => [s, average(cs, scale)!]));
}

function assignmentColumn(a: Assignment) {
  return {
    id: String(a._id),
    title: a.title,
    kind: a.kind,
    subject: a.subject,
    maxScore: a.maxScore,
    dueAt: a.dueAt ?? undefined,
    live: isAssignmentLive(a),
  };
}

/** Marks of every student of a class in the class teacher's published assignments. */
export async function classGradebook(
  cls: { _id: Types.ObjectId; teacher: Types.ObjectId },
  students: User[],
  scale: number,
) {
  const ids = students.map((s) => s._id);
  const assignments = await AssignmentModel.find({
    teacher: cls.teacher,
    status: 'published',
    $or: [{ classes: cls._id }, { students: { $in: ids } }],
  })
    .select('-questions')
    .sort({ dueAt: 1, publishedAt: 1, createdAt: 1 })
    .limit(500)
    .lean<Assignment[]>();
  const subs = await SubmissionModel.find({
    assignment: { $in: assignments.map((a) => a._id) },
    student: { $in: ids },
  })
    .select('assignment student status score pending publishedAt late')
    .lean<Submission[]>();
  const key = (a: unknown, s: unknown) => `${String(a)}:${String(s)}`;
  const grouped = new Map<string, Submission[]>();
  for (const s of subs) {
    const k = key(s.assignment, s.student);
    grouped.set(k, [...(grouped.get(k) ?? []), s]);
  }
  const inClass = (a: Assignment, sid: Types.ObjectId) =>
    a.classes.some((c) => String(c) === String(cls._id)) ||
    a.students.some((s) => String(s) === String(sid));

  const rows = students.map((st) => {
    const cells: Record<string, Cell | null> = {};
    const counted: { subject: string; cell: Cell }[] = [];
    for (const a of assignments) {
      if (!inClass(a, st._id)) continue;
      const best = countedAttempt(grouped.get(key(a._id, st._id)) ?? [], true);
      if (!best) {
        cells[String(a._id)] = null;
        continue;
      }
      const cell = {
        score: best.score!,
        max: a.maxScore,
        published: !!best.publishedAt,
        late: !!best.late,
      };
      cells[String(a._id)] = cell;
      counted.push({ subject: a.subject, cell });
    }
    return {
      student: { id: String(st._id), firstName: st.firstName, lastName: st.lastName },
      cells,
      average: average(
        counted.map((c) => c.cell),
        scale,
      ),
      bySubject: bySubject(counted, scale),
    };
  });

  const columns = assignments.map((a) => {
    const marks = rows.map((r) => r.cells[String(a._id)]).filter((c): c is Cell => !!c);
    return {
      ...assignmentColumn(a),
      average: marks.length
        ? round2(marks.reduce((n, c) => n + c.score, 0) / marks.length)
        : undefined,
      graded: marks.length,
    };
  });
  const averages = rows.map((r) => r.average).filter((v): v is number => v !== undefined);
  return {
    scale,
    assignments: columns,
    rows,
    subjects: [...new Set(assignments.map((a) => a.subject))],
    classAverage: averages.length
      ? round2(averages.reduce((n, v) => n + v, 0) / averages.length)
      : undefined,
  };
}

/** One student's published marks, for the student and linked parents. */
export async function studentGradebook(studentId: string, scale: number) {
  const sid = new Types.ObjectId(studentId);
  const classIds = await ClassMemberModel.find({ student: sid }).distinct('class');
  const assignments = await AssignmentModel.find({
    $and: [liveAssignmentFilter(), { $or: [{ classes: { $in: classIds } }, { students: sid }] }],
  })
    .select('-questions')
    .sort({ dueAt: 1, publishedAt: 1 })
    .limit(500)
    .lean<Assignment[]>();
  const subs = await SubmissionModel.find({
    student: sid,
    assignment: { $in: assignments.map((a) => a._id) },
  })
    .select('assignment status score pending publishedAt late submittedAt')
    .lean<Submission[]>();
  const teachers = await teacherNames(assignments);
  const items = assignments.map((a) => {
    const mine = subs.filter((s) => String(s.assignment) === String(a._id));
    const best = countedAttempt(mine, false);
    return {
      ...assignmentColumn(a),
      teacher: teachers.get(String(a.teacher)),
      submitted: mine.some((s) => s.status === 'submitted'),
      cell: best
        ? { score: best.score!, max: a.maxScore, published: true, late: !!best.late }
        : null,
    };
  });
  const counted = items.filter((i) => i.cell).map((i) => ({ subject: i.subject, cell: i.cell! }));
  return {
    scale,
    items,
    average: average(
      counted.map((c) => c.cell),
      scale,
    ),
    bySubject: bySubject(counted, scale),
  };
}
