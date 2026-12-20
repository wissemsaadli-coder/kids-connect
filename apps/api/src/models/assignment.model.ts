import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import {
  ASSIGNMENT_KINDS,
  ASSIGNMENT_MEDIA_KINDS,
  ASSIGNMENT_STATUSES,
  GRADES,
  SHOW_ANSWERS,
  SUBJECT_CODES,
  type Answer,
  type Question,
  type QuestionScore,
} from '@kc/shared';

/**
 * An exercise, homework, quiz or exam. Questions are validated with the
 * shared Zod schema before they are saved, so they are stored as plain data.
 */
const assignmentSchema = new Schema(
  {
    teacher: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    school: { type: Schema.Types.ObjectId, ref: 'School', index: true },
    course: { type: Schema.Types.ObjectId, ref: 'Course', index: true },
    kind: { type: String, enum: ASSIGNMENT_KINDS, required: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    instructions: { type: String, maxlength: 2000 },
    subject: { type: String, enum: SUBJECT_CODES, required: true },
    grade: { type: Number, enum: GRADES, required: true },
    classes: { type: [Schema.Types.ObjectId], ref: 'Class', default: [], index: true },
    students: { type: [Schema.Types.ObjectId], ref: 'User', default: [], index: true },
    questions: { type: [Schema.Types.Mixed], default: [] },
    status: { type: String, enum: ASSIGNMENT_STATUSES, default: 'draft' },
    publishAt: Date,
    publishedAt: Date,
    /** Set once students were told it is open (see notifications.service). */
    notifiedAt: Date,
    dueAt: Date,
    /** Set once the "due soon" and "missed" reminders were sent. */
    dueSoonNotifiedAt: Date,
    missedNotifiedAt: Date,
    /** Minutes per attempt. */
    timeLimit: Number,
    attempts: { type: Number, default: 1, min: 1 },
    maxScore: { type: Number, default: 10 },
    showAnswers: { type: String, enum: SHOW_ANSWERS, default: 'after_due' },
    lateAllowed: { type: Boolean, default: true },
    autoRelease: { type: Boolean, default: true },
    shuffleQuestions: { type: Boolean, default: false },
  },
  { timestamps: true },
);
assignmentSchema.index({ status: 1, publishAt: 1 });
assignmentSchema.index({ status: 1, dueAt: 1 });

export type Assignment = Omit<InferSchemaType<typeof assignmentSchema>, 'questions'> & {
  _id: Types.ObjectId;
  questions: Question[];
  createdAt: Date;
  updatedAt: Date;
};
export const AssignmentModel = model('Assignment', assignmentSchema);

/** True when targeted students can see the assignment now. */
export function isAssignmentLive(
  a: Pick<Assignment, 'status' | 'publishAt'>,
  now = new Date(),
): boolean {
  return a.status === 'published' && (!a.publishAt || a.publishAt <= now);
}

/**
 * One attempt of one student. Answers are kept while the student works
 * (draft saves) and frozen on submit.
 */
const submissionSchema = new Schema(
  {
    assignment: { type: Schema.Types.ObjectId, ref: 'Assignment', required: true },
    student: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    attempt: { type: Number, required: true, min: 1 },
    status: { type: String, enum: ['in_progress', 'submitted'], default: 'in_progress' },
    startedAt: { type: Date, default: () => new Date() },
    /** The time limit's end, if the assignment has one. */
    deadlineAt: Date,
    answers: { type: Schema.Types.Mixed, default: {} },
    submittedAt: Date,
    late: { type: Boolean, default: false },
    /** Submitted for the student when time ran out. */
    autoSubmitted: { type: Boolean, default: false },
    scores: { type: Schema.Types.Mixed, default: {} },
    points: Number,
    maxPoints: Number,
    /** Scaled to the assignment's max score. */
    score: Number,
    /** Questions waiting for the teacher. */
    pending: { type: Number, default: 0 },
    feedback: { type: String, maxlength: 3000 },
    /** A recorded comment from the teacher. */
    feedbackAudio: { type: Schema.Types.ObjectId, ref: 'AssignmentMedia' },
    gradedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    gradedAt: Date,
    /** When the student (and parents) could see the result. */
    publishedAt: Date,
  },
  { timestamps: true, minimize: false },
);
submissionSchema.index({ assignment: 1, student: 1, attempt: 1 }, { unique: true });
submissionSchema.index({ assignment: 1, status: 1 });

export type Submission = Omit<InferSchemaType<typeof submissionSchema>, 'answers' | 'scores'> & {
  _id: Types.ObjectId;
  answers: Record<string, Answer>;
  scores: Record<string, QuestionScore>;
  createdAt: Date;
  updatedAt: Date;
};
export const SubmissionModel = model('Submission', submissionSchema);

/**
 * A file on a question (uploaded by the teacher) or in an answer (uploaded
 * by a student). Stored in private storage; served from signed links.
 */
const assignmentMediaSchema = new Schema(
  {
    assignment: { type: Schema.Types.ObjectId, ref: 'Assignment', required: true, index: true },
    /** Set for answer files: only that attempt may use it. */
    submission: { type: Schema.Types.ObjectId, ref: 'Submission', index: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ASSIGNMENT_MEDIA_KINDS, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    originalName: { type: String, maxlength: 120 },
    storageKey: { type: String, required: true },
    sha256: { type: String, required: true },
  },
  { timestamps: true },
);
export type AssignmentMedia = InferSchemaType<typeof assignmentMediaSchema> & {
  _id: Types.ObjectId;
};
export const AssignmentMediaModel = model('AssignmentMedia', assignmentMediaSchema);
