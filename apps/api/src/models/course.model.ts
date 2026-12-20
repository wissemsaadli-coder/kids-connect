import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { COURSE_STATUSES, GRADES, MEDIA_KINDS, SUBJECT_CODES } from '@kc/shared';

/**
 * A course holds its outline (chapters and the order of their lessons).
 * Lesson content lives in its own collection, so opening the course page
 * never loads every lesson.
 */
const chapterSchema = new Schema({
  title: { type: String, required: true, maxlength: 120 },
  lessons: { type: [Schema.Types.ObjectId], default: [] },
});

const courseSchema = new Schema(
  {
    teacher: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    school: { type: Schema.Types.ObjectId, ref: 'School', index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, maxlength: 1000 },
    subject: { type: String, enum: SUBJECT_CODES, required: true },
    grade: { type: Number, enum: GRADES, required: true },
    classes: { type: [Schema.Types.ObjectId], ref: 'Class', default: [], index: true },
    status: { type: String, enum: COURSE_STATUSES, default: 'draft' },
    /** A published course is shown to students from this time on (none = at once). */
    publishAt: Date,
    publishedAt: Date,
    /** Set once students were told it is open (see notifications.service). */
    notifiedAt: Date,
    chapters: { type: [chapterSchema], default: [] },
    /** Cover picture (see images.service). */
    cover: { type: Schema.Types.ObjectId, ref: 'Image' },
  },
  { timestamps: true },
);

export type Course = InferSchemaType<typeof courseSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
  chapters: { _id: Types.ObjectId; title: string; lessons: Types.ObjectId[] }[];
};
export const CourseModel = model('Course', courseSchema);

/** True when students can see the course now. */
export function isLive(c: Pick<Course, 'status' | 'publishAt'>, now = new Date()) {
  return c.status === 'published' && (!c.publishAt || c.publishAt <= now);
}

const blockSchema = new Schema(
  {
    type: { type: String, required: true },
    text: String,
    media: { type: Schema.Types.ObjectId, ref: 'CourseMedia' },
    caption: String,
    label: String,
    url: String,
    videoId: String,
  },
  { _id: false },
);

const lessonSchema = new Schema(
  {
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    title: { type: String, required: true, maxlength: 120 },
    blocks: { type: [blockSchema], default: [] },
  },
  { timestamps: true },
);
export type Lesson = InferSchemaType<typeof lessonSchema> & {
  _id: Types.ObjectId;
  updatedAt: Date;
};
export const LessonModel = model('Lesson', lessonSchema);

const progressSchema = new Schema({
  student: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  course: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
  lesson: { type: Schema.Types.ObjectId, ref: 'Lesson', required: true },
  completedAt: { type: Date, default: () => new Date() },
});
progressSchema.index({ student: 1, lesson: 1 }, { unique: true });
progressSchema.index({ course: 1, student: 1 });
export type LessonProgress = InferSchemaType<typeof progressSchema> & { _id: Types.ObjectId };
export const LessonProgressModel = model('LessonProgress', progressSchema);

/** An uploaded image, video or PDF. The file is in private storage under a random key. */
const mediaSchema = new Schema(
  {
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: MEDIA_KINDS, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    originalName: { type: String, maxlength: 120 },
    storageKey: { type: String, required: true },
    sha256: { type: String, required: true },
  },
  { timestamps: true },
);
export type CourseMedia = InferSchemaType<typeof mediaSchema> & { _id: Types.ObjectId };
export const CourseMediaModel = model('CourseMedia', mediaSchema);
