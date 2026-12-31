import type { Request } from 'express';
import { randomInt } from 'node:crypto';
import { Types } from 'mongoose';
import { CODE_ALPHABET, PARENT_KEY_LENGTH, formatParentKey, type StudentInput } from '@kc/shared';
import { decrypt, encrypt, lookupHash, randomString } from '../lib/crypto.js';
import { hashPassword } from '../lib/password.js';
import { ClassMemberModel, ClassModel } from '../models/class.model.js';
import { ParentLinkModel } from '../models/parentLink.model.js';
import { RefreshTokenModel } from '../models/refreshToken.model.js';
import { UserModel, type User } from '../models/user.model.js';
import type { AuthUser } from '../middleware/auth.js';
import { audit } from './audit.service.js';

/** Short, easy words a 6-year-old can type; with 4 digits: about 300 000 combinations. */
const WORDS = [
  'lion',
  'tigre',
  'zebra',
  'panda',
  'koala',
  'lapin',
  'chat',
  'ours',
  'loup',
  'renard',
  'soleil',
  'lune',
  'etoile',
  'nuage',
  'pomme',
  'olive',
  'datte',
  'citron',
  'fleur',
  'arbre',
  'bateau',
  'avion',
  'velo',
  'train',
  'livre',
  'stylo',
  'ballon',
  'piano',
  'robot',
  'fusee',
];

/** Student passwords are set for children (no e-mail, typed on a tablet); login lockout and rate limits protect them. */
export function generateStudentPassword(): string {
  return `${WORDS[randomInt(WORDS.length)]}${randomString('0123456789', 4)}`;
}

/** Latin letters only: Arabic names become "eleve", the teacher still sees the real name. */
function latinSlug(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

export async function generateUsername(firstName: string, lastName: string): Promise<string> {
  const first = latinSlug(firstName).slice(0, 12);
  const last = latinSlug(lastName).slice(0, 12);
  const base = first.length >= 2 ? (last ? `${first}.${last}` : first) : 'eleve';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = `${base}${randomString('0123456789', attempt < 10 ? 2 : 4)}`;
    if (!(await UserModel.exists({ username: candidate }))) return candidate;
  }
  return `eleve${randomString('0123456789', 8)}`;
}

export function newParentKey() {
  const raw = randomString(CODE_ALPHABET, PARENT_KEY_LENGTH);
  return { raw, enc: encrypt(raw), hash: lookupHash(raw) };
}

export interface NewStudentCredentials {
  id: string;
  firstName: string;
  lastName: string;
  username: string;
  password: string;
  parentKey: string;
}

/** Creates one student account with a generated username, password and parent key. */
export async function createStudentAccount(
  input: StudentInput,
  creator: { id: string; role: 'teacher' | 'parent' | 'admin' },
): Promise<NewStudentCredentials> {
  const password = generateStudentPassword();
  const key = newParentKey();
  for (let attempt = 0; ; attempt += 1) {
    const username = await generateUsername(input.firstName, input.lastName);
    try {
      const user = await UserModel.create({
        role: 'student',
        status: 'active',
        firstName: input.firstName,
        lastName: input.lastName,
        username,
        passwordHash: await hashPassword(password),
        passwordChangedAt: new Date(),
        studentProfile: {
          grade: input.grade,
          createdBy: creator.id,
          createdByRole: creator.role,
          parentKeyEnc: key.enc,
          parentKeyHash: key.hash,
          parentKeyIssuedAt: new Date(),
        },
      });
      return {
        id: String(user._id),
        firstName: user.firstName,
        lastName: user.lastName,
        username,
        password,
        parentKey: formatParentKey(key.raw),
      };
    } catch (err) {
      // A username taken between the check and the insert: try another one.
      if ((err as { code?: number }).code === 11000 && attempt < 3) continue;
      throw err;
    }
  }
}

export async function readParentKey(studentId: string): Promise<string> {
  const s = await UserModel.findById(studentId).select('+studentProfile.parentKeyEnc').lean<User>();
  const enc = s?.studentProfile?.parentKeyEnc;
  return enc ? formatParentKey(decrypt(enc)) : '';
}

/** New key for future links; parents already linked stay linked. */
export async function regenerateParentKey(req: Request, studentId: string) {
  const key = newParentKey();
  await UserModel.updateOne(
    { _id: studentId, role: 'student' },
    {
      $set: {
        'studentProfile.parentKeyEnc': key.enc,
        'studentProfile.parentKeyHash': key.hash,
        'studentProfile.parentKeyIssuedAt': new Date(),
      },
    },
  );
  await audit(req, {
    action: 'student.parent_key_regenerated',
    actorId: req.user?.id,
    targetType: 'user',
    targetId: studentId,
  });
  return formatParentKey(key.raw);
}

/** Sets a new generated password and signs the child out everywhere. */
export async function resetStudentPassword(req: Request, studentId: string) {
  const password = generateStudentPassword();
  await UserModel.updateOne(
    { _id: studentId, role: 'student' },
    {
      $set: {
        passwordHash: await hashPassword(password),
        passwordChangedAt: new Date(),
        failedLoginCount: 0,
      },
      $unset: { lockedUntil: 1 },
      $inc: { tokenVersion: 1 },
    },
  );
  await RefreshTokenModel.updateMany(
    { user: studentId, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
  await audit(req, {
    action: 'student.password_reset',
    actorId: req.user?.id,
    targetType: 'user',
    targetId: studentId,
  });
  return password;
}

/** Linked parents of a student (first names only, to show "also linked: Amel"). */
export async function linkedParents(studentId: string) {
  const links = await ParentLinkModel.find({ student: studentId }).lean();
  const parents = await UserModel.find({ _id: { $in: links.map((l) => l.parent) } })
    .select('firstName lastName')
    .lean<User[]>();
  return parents.map((p) => ({ id: String(p._id), firstName: p.firstName, lastName: p.lastName }));
}

/**
 * Who may manage a student (reset password, see or regenerate the parent key):
 * an admin, a parent linked to the child, or a teacher who has the child in
 * one of their classes or created the account.
 */
export async function canManageStudent(user: AuthUser, student: User): Promise<boolean> {
  if (student.role !== 'student') return false;
  if (user.role === 'admin') return true;
  if (user.role === 'parent') {
    return Boolean(await ParentLinkModel.exists({ parent: user.id, student: student._id }));
  }
  if (user.role === 'teacher') {
    if (String(student.studentProfile?.createdBy) === user.id) return true;
    const classIds = await ClassModel.find({ teacher: user.id }).distinct('_id');
    return Boolean(
      await ClassMemberModel.exists({ class: { $in: classIds }, student: student._id }),
    );
  }
  return false;
}

/**
 * May this user follow the pupil's work? The pupil, a linked parent, the
 * pupil's teachers, the school's director and the admin.
 */
export async function canSeeStudent(u: AuthUser, studentId: string): Promise<boolean> {
  const sid = new Types.ObjectId(studentId);
  if (u.role === 'student') return u.id === studentId;
  const student = await UserModel.findOne({ _id: sid, role: 'student' }).select('_id').lean<User>();
  if (!student) return false;
  if (u.role === 'admin') return true;
  if (u.role === 'parent')
    return !!(await ParentLinkModel.exists({ parent: new Types.ObjectId(u.id), student: sid }));
  const classIds = await ClassMemberModel.find({ student: sid }).distinct('class');
  if (u.role === 'teacher')
    return !!(await ClassModel.exists({
      _id: { $in: classIds },
      teacher: new Types.ObjectId(u.id),
    }));
  if (u.role === 'director' && u.schoolId)
    return !!(await ClassModel.exists({
      _id: { $in: classIds },
      school: new Types.ObjectId(u.schoolId),
    }));
  return false;
}

export function toObjectId(id: string) {
  return new Types.ObjectId(id);
}
