import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { CLASS_VISIBILITIES, GRADES, JOIN_MODES } from '@kc/shared';

const classSchema = new Schema(
  {
    teacher: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    school: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    grade: { type: Number, enum: GRADES, required: true },
    /** Subject codes, checked against the subjects list by the routes. */
    subjects: { type: [String], default: [] },
    schoolYear: { type: String, required: true },
    description: { type: String, maxlength: 500 },
    visibility: { type: String, enum: CLASS_VISIBILITIES, required: true },
    joinMode: { type: String, enum: JOIN_MODES, required: true },
    /** Set only for public classes in "code" mode. */
    joinCode: { type: String },
    archived: { type: Boolean, default: false },
    /** Cover picture (see images.service). */
    cover: { type: Schema.Types.ObjectId, ref: 'Image' },
  },
  { timestamps: true },
);
classSchema.index(
  { joinCode: 1 },
  { unique: true, partialFilterExpression: { joinCode: { $type: 'string' } } },
);
classSchema.index({ visibility: 1, archived: 1, grade: 1 });
classSchema.index({ name: 'text', description: 'text' });

export type Class = InferSchemaType<typeof classSchema> & { _id: Types.ObjectId; createdAt: Date };
export const ClassModel = model('Class', classSchema);

/** Students are kept in their own collection so a class never becomes an unbounded array. */
const memberSchema = new Schema(
  {
    class: { type: Schema.Types.ObjectId, ref: 'Class', required: true },
    student: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    addedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    via: { type: String, enum: ['teacher', 'code', 'request'], required: true },
  },
  { timestamps: true },
);
memberSchema.index({ class: 1, student: 1 }, { unique: true });
export type ClassMember = InferSchemaType<typeof memberSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const ClassMemberModel = model('ClassMember', memberSchema);

const joinRequestSchema = new Schema(
  {
    class: { type: Schema.Types.ObjectId, ref: 'Class', required: true },
    student: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'rejected', 'cancelled'],
      default: 'pending',
    },
    message: { type: String, maxlength: 200 },
    response: { type: String, maxlength: 200 },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    decidedAt: Date,
  },
  { timestamps: true },
);
// At most one open request per student and class.
joinRequestSchema.index(
  { class: 1, student: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
joinRequestSchema.index({ class: 1, status: 1, createdAt: 1 });
export type JoinRequest = InferSchemaType<typeof joinRequestSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const JoinRequestModel = model('JoinRequest', joinRequestSchema);

const attendanceSchema = new Schema(
  {
    class: { type: Schema.Types.ObjectId, ref: 'Class', required: true },
    /** Local school day, YYYY-MM-DD. */
    date: { type: String, required: true },
    records: [
      {
        _id: false,
        student: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        status: { type: String, enum: ['present', 'absent', 'late'], required: true },
      },
    ],
    markedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
attendanceSchema.index({ class: 1, date: 1 }, { unique: true });
attendanceSchema.index({ 'records.student': 1, date: -1 });
export type Attendance = InferSchemaType<typeof attendanceSchema> & { _id: Types.ObjectId };
export const AttendanceModel = model('Attendance', attendanceSchema);
