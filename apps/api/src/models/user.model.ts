import type { Types } from 'mongoose';
import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import {
  ACCOUNT_STATUSES,
  EMAIL_NOTIFICATION_TYPES,
  APPLICATION_STATUSES,
  GRADES,
  LANGUAGES,
  ROLES,
} from '@kc/shared';
import { imageUrl } from '../services/images.service.js';

const teacherProfileSchema = new Schema(
  {
    school: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    grades: { type: [Number], enum: GRADES, default: [] },
    // A teacher can teach several subjects (decision Dec 2026).
    subjects: { type: [String], default: [] },
    // draft -> submitted -> (changes_requested -> submitted)* -> decided
    applicationStatus: { type: String, enum: APPLICATION_STATUSES, default: 'draft' },
    submittedAt: Date,
    changesReason: { type: String, maxlength: 500 },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    rejectionReason: { type: String, maxlength: 500 },
    /** Set when the director removes a teacher who left the school. */
    removedAt: Date,
    removedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    removedReason: { type: String, maxlength: 300 },
    /** A few words shown on the teacher's profile. */
    bio: { type: String, maxlength: 500 },
    yearsOfExperience: { type: Number, min: 0, max: 50 },
  },
  { _id: false },
);

const directorProfileSchema = new Schema(
  {
    school: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    /**
     * Directors who ask for an account go through the same review as
     * teachers (decided by an admin). Directors an admin creates have none.
     */
    applicationStatus: { type: String, enum: APPLICATION_STATUSES },
    submittedAt: Date,
    changesReason: { type: String, maxlength: 500 },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
    rejectionReason: { type: String, maxlength: 500 },
  },
  { _id: false },
);

const studentProfileSchema = new Schema(
  {
    grade: { type: Number, enum: GRADES },
    birthDate: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdByRole: { type: String, enum: ['teacher', 'parent', 'admin'] },
    /** Parent linking key: encrypted (it must be shown again) plus a lookup HMAC. */
    parentKeyEnc: { type: String, select: false },
    parentKeyHash: { type: String, select: false },
    parentKeyIssuedAt: Date,
  },
  { _id: false },
);

/** E-mail switches per notification type; unset keeps the default. */
const notificationPrefsSchema = new Schema(
  Object.fromEntries(EMAIL_NOTIFICATION_TYPES.map((t) => [t, { type: Boolean }])),
  { _id: false },
);

const userSchema = new Schema(
  {
    role: { type: String, enum: ROLES, required: true, index: true },
    status: {
      type: String,
      enum: ACCOUNT_STATUSES,
      required: true,
      default: 'active',
      index: true,
    },
    firstName: { type: String, required: true, trim: true, maxlength: 80 },
    lastName: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, lowercase: true, trim: true, maxlength: 254 },
    username: { type: String, lowercase: true, trim: true, maxlength: 32 },
    phone: { type: String, trim: true, maxlength: 20 },
    passwordHash: { type: String, required: true, select: false },
    /** Set when the user proves they own the e-mail address. */
    emailVerifiedAt: Date,
    language: { type: String, enum: LANGUAGES, default: 'ar' },
    avatarUrl: String,
    /** Profile photo (see images.service). */
    avatar: { type: Schema.Types.ObjectId, ref: 'Image' },
    tokenVersion: { type: Number, default: 0 },
    failedLoginCount: { type: Number, default: 0, select: false },
    lockedUntil: { type: Date, select: false },
    lastLoginAt: Date,
    passwordChangedAt: Date,
    /** Two-step sign-in (authenticator app). The secret is encrypted. */
    twoFactorEnabledAt: Date,
    twoFactorSecretEnc: { type: String, select: false },
    /** A secret being set up, until the first code confirms it. */
    twoFactorPendingEnc: { type: String, select: false },
    /** Last code step used, so a code works only once. */
    twoFactorLastStep: { type: Number, select: false },
    /** Lookup hashes of unused recovery codes. */
    twoFactorRecovery: { type: [String], select: false, default: undefined },
    teacherProfile: teacherProfileSchema,
    directorProfile: directorProfileSchema,
    studentProfile: studentProfileSchema,
    notificationPrefs: { type: notificationPrefsSchema, default: undefined },
  },
  { timestamps: true },
);

// Email for adults, username for students; each unique when present.
userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } } },
);
userSchema.index(
  { username: 1 },
  { unique: true, partialFilterExpression: { username: { $type: 'string' } } },
);
userSchema.index({ 'teacherProfile.school': 1, status: 1 });
userSchema.index(
  { 'studentProfile.parentKeyHash': 1 },
  {
    unique: true,
    partialFilterExpression: { 'studentProfile.parentKeyHash': { $type: 'string' } },
  },
);

export type User = InferSchemaType<typeof userSchema> & { _id: Types.ObjectId };
export type UserDoc = HydratedDocument<InferSchemaType<typeof userSchema>>;
export const UserModel = model('User', userSchema);

/** The application part of a teacher's or director's profile. */
export function applicantProfile(
  u: Partial<Pick<User, 'role' | 'teacherProfile' | 'directorProfile'>>,
) {
  return u.role === 'director' ? u.directorProfile : u.teacherProfile;
}

/** The only shape of a user ever sent to a client. */
export function toPublicUser(
  u: Pick<User, '_id' | 'role' | 'status' | 'firstName' | 'lastName' | 'language'> & Partial<User>,
) {
  return {
    id: String(u._id),
    role: u.role,
    status: u.status,
    firstName: u.firstName,
    lastName: u.lastName,
    email: u.email ?? undefined,
    username: u.username ?? undefined,
    phone: u.phone ?? undefined,
    language: u.language,
    avatarUrl: imageUrl(u.avatar) ?? u.avatarUrl ?? undefined,
    bio: u.teacherProfile?.bio ?? undefined,
    yearsOfExperience: u.teacherProfile?.yearsOfExperience ?? undefined,
    schoolId:
      u.teacherProfile?.school?.toString() ?? u.directorProfile?.school?.toString() ?? undefined,
    grades: u.teacherProfile?.grades ?? undefined,
    subjects: u.teacherProfile?.subjects ?? undefined,
    grade: u.studentProfile?.grade ?? undefined,
    emailVerified: u.email ? Boolean(u.emailVerifiedAt) : undefined,
    twoFactorEnabled: u.role === 'student' ? undefined : Boolean(u.twoFactorEnabledAt),
    applicationStatus: applicantProfile(u)?.applicationStatus ?? undefined,
    submittedAt: applicantProfile(u)?.submittedAt ?? undefined,
    changesReason: applicantProfile(u)?.changesReason ?? undefined,
    rejectionReason: applicantProfile(u)?.rejectionReason ?? undefined,
    removedReason: u.teacherProfile?.removedReason ?? undefined,
    removedAt: u.teacherProfile?.removedAt ?? undefined,
    createdAt: u.createdAt,
  };
}
export type PublicUser = ReturnType<typeof toPublicUser>;
