import type {
  ApplicationStatus,
  Grade,
  LocalizedText,
  Role,
  TeacherDocumentType,
} from '@kc/shared';
import type { Settings } from './settingsType';

export interface User {
  id: string;
  role: Role;
  status: 'active' | 'pending' | 'rejected' | 'suspended';
  firstName: string;
  lastName: string;
  email?: string;
  username?: string;
  phone?: string;
  language: 'ar' | 'fr' | 'en';
  schoolId?: string;
  grades?: Grade[];
  subjects?: string[];
  grade?: Grade;
  createdAt?: string;
  emailVerified?: boolean;
  applicationStatus?: ApplicationStatus;
  submittedAt?: string;
  changesReason?: string;
  rejectionReason?: string;
}

export interface TeacherDocument {
  id: string;
  type: TeacherDocumentType;
  mimeType: string;
  size: number;
  originalName?: string;
  uploadedAt: string;
  deleted?: boolean;
}

export interface ApplicationSummary {
  user: User;
  school: { id: string; name: string; nameAr?: string; type: 'public' | 'private' } | null;
  documents: TeacherDocument[];
  missing: TeacherDocumentType[][];
  editable: boolean;
}

export interface School {
  id: string;
  name: string;
  nameAr?: string;
  type: 'public' | 'private';
  governorate: string;
  delegation: string;
  code?: string;
  active: boolean;
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export interface ReferenceData {
  governorates: { code: string; name: LocalizedText }[];
  grades: { value: Grade; label: LocalizedText }[];
  subjects: { code: string; name: LocalizedText; grades: Grade[] }[];
}

export type { Settings };

export interface ClassSummary {
  id: string;
  name: string;
  grade: Grade;
  subjects: string[];
  schoolYear: string;
  description?: string;
  visibility: 'public' | 'private';
  joinMode: 'request' | 'code';
  archived: boolean;
  joinCode?: string;
  teacher?: { id: string; firstName: string; lastName: string };
  school?: { id: string; name: string; nameAr?: string };
  studentCount: number;
  access: 'owner' | 'school' | 'member' | 'public';
  myRequest?: 'pending' | 'rejected';
}

export interface StudentRow {
  id: string;
  firstName: string;
  lastName: string;
  username?: string;
  grade?: Grade;
  parentsLinked?: number;
  status?: string;
}

/** Shown once, after creating an account or resetting its password. */
export interface StudentCredentials {
  id?: string;
  firstName: string;
  lastName: string;
  username: string;
  password: string;
  parentKey: string;
}

export interface JoinRequestRow {
  id: string;
  message?: string;
  createdAt: string;
  student: StudentRow;
}

export interface ChildSummary extends StudentRow {
  classCount: number;
}

export interface ChildDetail {
  child: StudentRow;
  parentKey: string;
  parents: { id: string; firstName: string; lastName: string; isMe: boolean }[];
  classes: {
    id: string;
    name: string;
    grade: Grade;
    subjects: string[];
    teacher?: { firstName: string; lastName: string };
  }[];
  attendance: { date: string; status: 'absent' | 'late'; className?: string }[];
  courses: CourseSummary[];
}

export interface CourseProgress {
  done: number;
  total: number;
}

export interface CourseSummary {
  id: string;
  title: string;
  description?: string;
  subject: string;
  grade: Grade;
  classIds: string[];
  status: 'draft' | 'published';
  publishAt?: string;
  live: boolean;
  lessonCount: number;
  chapterCount: number;
  updatedAt: string;
  teacher?: { firstName: string; lastName: string };
  progress?: CourseProgress;
}

export interface CourseDetail extends CourseSummary {
  access: 'owner' | 'school' | 'student' | 'parent';
  classes: { id: string; name: string; archived: boolean }[];
  chapters: {
    id: string;
    title: string;
    lessons: { id: string; title: string; blockCount: number; done?: boolean }[];
  }[];
}

export interface MediaInfo {
  id: string;
  kind: 'image' | 'video' | 'file';
  mimeType: string;
  size: number;
  name?: string;
  url: string;
}

export type BlockView =
  | { type: 'heading' | 'text'; text: string }
  | { type: 'image'; media: MediaInfo; caption?: string }
  | { type: 'video'; media: MediaInfo }
  | { type: 'file'; media: MediaInfo; label?: string }
  | { type: 'youtube'; videoId: string }
  | { type: 'link'; url: string; label?: string };

export interface LessonView {
  id: string;
  title: string;
  chapter?: { id: string; title: string };
  blocks: BlockView[];
  updatedAt: string;
  done?: boolean;
  previous?: { id: string; title: string };
  next?: { id: string; title: string };
  position: number;
  total: number;
}
