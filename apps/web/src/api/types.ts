import type {
  Answer,
  ApplicationStatus,
  AssignmentKind,
  AssignmentMediaKind,
  Grade,
  Question,
  QuestionScore,
  ShowAnswers,
  StudentQuestion,
  LocalizedText,
  Role,
  TeacherDocumentType,
} from '@kc/shared';
import type { Settings } from './settingsType';

export interface User {
  id: string;
  role: Role;
  status: 'active' | 'pending' | 'rejected' | 'suspended' | 'deleted';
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
  twoFactorEnabled?: boolean;
  applicationStatus?: ApplicationStatus;
  submittedAt?: string;
  changesReason?: string;
  rejectionReason?: string;
  removedReason?: string;
  removedAt?: string;
  avatarUrl?: string;
  bio?: string;
  yearsOfExperience?: number;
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
  regionalDirectorate?: string;
  phone?: string;
  address?: string;
  logoUrl?: string;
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
  subjects: { code: string; name: LocalizedText; grades: Grade[]; active: boolean }[];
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
  coverUrl?: string;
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
    teacher?: { id: string; firstName: string; lastName: string };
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
  coverUrl?: string;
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
  assignments: AssignmentSummary[];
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

// ---- Assignments ----------------------------------------------------------------------------

export interface AssignmentMediaInfo {
  id: string;
  kind: AssignmentMediaKind;
  mimeType: string;
  size: number;
  name?: string;
  url: string;
}

export interface AssignmentSummary {
  id: string;
  title: string;
  kind: AssignmentKind;
  subject: string;
  grade: Grade;
  courseId?: string;
  classIds: string[];
  studentIds: string[];
  status: 'draft' | 'published';
  live: boolean;
  publishAt?: string;
  dueAt?: string;
  timeLimit?: number;
  attempts: number;
  maxScore: number;
  questionCount: number;
  totalPoints: number;
  updatedAt: string;
  teacher?: { firstName: string; lastName: string };
  /** Teacher lists. */
  submitted?: number;
  toGrade?: number;
  /** Student lists. */
  mine?: {
    attemptsUsed: number;
    inProgress?: string;
    submitted: boolean;
    awaitingResult: boolean;
    score?: number;
  };
}

interface AssignmentSettings extends AssignmentSummary {
  instructions?: string;
  showAnswers: ShowAnswers;
  lateAllowed: boolean;
  autoRelease: boolean;
  shuffleQuestions: boolean;
}

export interface AssignmentTeacherDetail extends AssignmentSettings {
  access: 'owner' | 'school';
  questions: Question[];
  media: Record<string, AssignmentMediaInfo>;
  classes: { id: string; name: string; archived: boolean }[];
  students: { id: string; firstName: string; lastName: string }[];
  locked: boolean;
  submissionCount: number;
}

export interface AttemptSummary {
  id: string;
  attempt: number;
  status: 'in_progress' | 'submitted';
  startedAt: string;
  submittedAt?: string;
  late: boolean;
  autoSubmitted: boolean;
  published: boolean;
  score?: number;
  pending?: number;
}

export interface AssignmentStudentDetail extends AssignmentSettings {
  access: 'student' | 'parent';
  attemptsList: AttemptSummary[];
  inProgress?: string;
  canStart: boolean;
  score?: number;
}

export type AssignmentDetail = AssignmentTeacherDetail | AssignmentStudentDetail;

export type PlayerQuestion = StudentQuestion & {
  id: string;
  prompt: string;
  points: number;
  media?: string;
  solution?: Question;
  score?: number | null;
};

export interface StudentAttempt {
  id: string;
  attempt: number;
  status: 'in_progress' | 'submitted';
  startedAt: string;
  endsAt?: string;
  submittedAt?: string;
  late: boolean;
  autoSubmitted: boolean;
  answers: Record<string, Answer>;
  questions: PlayerQuestion[];
  media: Record<string, AssignmentMediaInfo>;
  result?: {
    score: number;
    maxScore: number;
    points: number;
    maxPoints: number;
    pending: number;
    feedback?: string;
    feedbackAudio?: AssignmentMediaInfo;
  };
  answersShown: boolean;
}

export interface TeacherAttempt {
  id: string;
  attempt: number;
  status: 'in_progress' | 'submitted';
  student?: { id: string; firstName: string; lastName: string };
  startedAt: string;
  submittedAt?: string;
  late: boolean;
  autoSubmitted: boolean;
  answers: Record<string, Answer>;
  scores: Record<string, QuestionScore>;
  questions: Question[];
  media: Record<string, AssignmentMediaInfo>;
  points?: number;
  maxPoints?: number;
  score?: number;
  maxScore: number;
  pending?: number;
  feedback?: string;
  feedbackAudio?: AssignmentMediaInfo;
  gradedAt?: string;
  publishedAt?: string;
}

export interface SubmissionRow {
  student: { id: string; firstName: string; lastName: string };
  attempts: AttemptSummary[];
  best?: AttemptSummary;
}

// ---- Gradebook -------------------------------------------------------------------------------

export interface GradeCell {
  score: number;
  max: number;
  published: boolean;
  late: boolean;
}

export interface GradebookColumn {
  id: string;
  title: string;
  kind: AssignmentKind;
  subject: string;
  maxScore: number;
  dueAt?: string;
  live: boolean;
  average?: number;
  graded?: number;
}

export interface ClassGradebook {
  class: { id: string; name: string; grade: Grade };
  scale: number;
  assignments: GradebookColumn[];
  rows: {
    student: { id: string; firstName: string; lastName: string };
    cells: Record<string, GradeCell | null>;
    average?: number;
    bySubject: Record<string, number>;
  }[];
  subjects: string[];
  classAverage?: number;
}

export interface StudentGradebook {
  scale: number;
  items: (GradebookColumn & {
    teacher?: { firstName: string; lastName: string };
    submitted: boolean;
    cell: GradeCell | null;
  })[];
  average?: number;
  bySubject: Record<string, number>;
}

export interface TwoFactorStatus {
  enabled: boolean;
  enabledAt?: string;
  required: boolean;
  recoveryCodesLeft?: number;
}
