import { createHash } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import sharp from 'sharp';
import {
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
  currentSchoolYear,
  questionSchema,
  totalScore,
  type Answer,
  type Question,
  type QuestionInput,
} from '@kc/shared';
import { logger } from '../lib/logger.js';
import { hashPassword } from '../lib/password.js';
import { getStorage } from '../lib/storage.js';
import { AssignmentModel, SubmissionModel } from '../models/assignment.model.js';
import {
  AttendanceModel,
  ClassMemberModel,
  ClassModel,
  JoinRequestModel,
} from '../models/class.model.js';
import { CourseModel, LessonModel, LessonProgressModel } from '../models/course.model.js';
import {
  CommentModel,
  HomeMediaModel,
  HomeModel,
  PostModel,
  ReactionModel,
} from '../models/home.model.js';
import { ConversationModel, MessageModel } from '../models/message.model.js';
import { AnnouncementModel, NotificationModel } from '../models/notification.model.js';
import { ParentLinkModel } from '../models/parentLink.model.js';
import { RefreshTokenModel } from '../models/refreshToken.model.js';
import { SchoolModel } from '../models/school.model.js';
import { SettingModel } from '../models/setting.model.js';
import { UserModel } from '../models/user.model.js';
import { scoreAttempt } from './assignments.service.js';
import { COURSES, PUPILS, QUESTIONS, WRITINGS } from './demo.content.js';
import { storeImage } from './images.service.js';
import { syncRewards } from './rewards.service.js';
import { clearSettingsCache } from './settings.service.js';
import { newParentKey } from './students.service.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MARKER = 'demoDatabase';

/**
 * The same id at every start, from a name. Visitors stay signed in, and
 * links they opened keep working, when the demo starts again.
 */
export function demoId(name: string) {
  return new Types.ObjectId(createHash('sha256').update(`demo:${name}`).digest('hex').slice(0, 24));
}

/** A number from 0 to 1 that is always the same for a name, so marks look varied but stable. */
function chance(name: string) {
  return createHash('sha256').update(name).digest().readUInt32BE(0) / 2 ** 32;
}

/**
 * Wipes the demo database and fills it again. Only a database that was empty
 * the first time gets the marker, so real data can never be wiped by turning
 * DEMO_MODE on by mistake.
 */
export async function resetDemo() {
  if (!(await SettingModel.exists({ key: MARKER }))) {
    if (await UserModel.exists({}))
      throw new Error('DEMO_MODE needs its own empty database: this one already has accounts');
    await SettingModel.create({ key: MARKER, value: true });
  }
  await Promise.all(
    Object.values(mongoose.models)
      .filter((m) => m !== RefreshTokenModel && m !== SettingModel)
      .map((m) => m.deleteMany({})),
  );
  await SettingModel.deleteMany({ key: { $ne: MARKER } });
  // Shared accounts cannot each have an authenticator app.
  await SettingModel.create({ key: 'twoFactorRequired', value: false });
  clearSettingsCache();
  await fill();
  logger.info('demo data ready');
}

/* ------------------------------- Accounts ------------------------------- */

const SCHOOL = demoId('school');
const id = {
  teacher: demoId('teacher@demo.tn'),
  french: demoId('french.teacher@demo.tn'),
  parent: demoId('parent@demo.tn'),
  director: demoId('director@demo.tn'),
  admin: demoId('admin@demo.tn'),
  yassine: demoId('student.demo'),
  amira: demoId('Amira Ben Salah'),
  otherParent: demoId('parent.mansouri'),
};
const pupilId = (name: string) => (name === 'Yassine Ben Salah' ? id.yassine : demoId(name));
const names = (full: string) => {
  const [firstName = '', ...rest] = full.split(' ');
  return { firstName, lastName: rest.join(' ') };
};

async function addPeople(now: number) {
  await SchoolModel.insertMany([
    {
      _id: SCHOOL,
      name: 'École primaire Les Oliviers',
      nameAr: 'مدرسة الزياتين الابتدائية',
      type: 'public',
      governorate: 'TUN',
      delegation: 'Bab Bhar',
      code: 'DEMO-001',
    },
    {
      _id: demoId('school2'),
      name: 'École primaire La Corniche',
      nameAr: 'مدرسة الكورنيش الابتدائية',
      type: 'public',
      governorate: 'BIZ',
      delegation: 'Bizerte Nord',
      code: 'DEMO-002',
    },
  ]);

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const base = {
    status: 'active',
    passwordHash,
    passwordChangedAt: new Date(now),
    language: 'fr',
    createdAt: new Date(now - 90 * DAY),
  };
  const adult = { ...base, emailVerifiedAt: new Date(now - 90 * DAY) };
  const teacherProfile = (subjects: string[], grades: number[], extra: object) => ({
    school: SCHOOL,
    subjects,
    grades,
    applicationStatus: 'decided',
    ...extra,
  });
  const waiting = (days: number) => ({
    applicationStatus: 'submitted',
    submittedAt: new Date(now - days * DAY),
  });
  const profiles: Record<string, object> = {
    teacher: {
      teacherProfile: teacherProfile(['arabic', 'mathematics'], [3], {
        bio: 'Enseignante de 3e année, passionnée de lecture et de jeux mathématiques.',
        yearsOfExperience: 12,
      }),
    },
    teacher_french: {
      teacherProfile: teacherProfile(['french'], [3, 5], {
        bio: 'Le français par les histoires et le théâtre.',
        yearsOfExperience: 7,
      }),
    },
    pending_teacher: {
      status: 'pending',
      teacherProfile: teacherProfile(['english'], [4, 5, 6], waiting(1)),
    },
    director: { directorProfile: { school: SCHOOL } },
  };
  const signIn = DEMO_ACCOUNTS.filter((a) => a.role !== 'student').map((a) => ({
    _id: demoId(a.identifier),
    ...adult,
    role: a.role,
    email: a.identifier,
    ...names(a.name),
    ...profiles[a.key],
  }));
  // Applicants nobody signs in as: visitors can approve or refuse them.
  const others = [
    {
      _id: demoId('applicant1'),
      role: 'teacher',
      email: 'h.brahmi@demo.invalid',
      ...names('Hatem Brahmi'),
      status: 'pending',
      teacherProfile: teacherProfile(['mathematics', 'computing'], [5, 6], waiting(2)),
    },
    {
      _id: demoId('applicant2'),
      role: 'teacher',
      email: 'o.rezgui@demo.invalid',
      ...names('Olfa Rezgui'),
      status: 'pending',
      teacherProfile: teacherProfile(['arabic', 'art'], [1, 2], waiting(4)),
    },
    {
      _id: demoId('applicant3'),
      role: 'director',
      email: 'r.chaabane@demo.invalid',
      ...names('Ridha Chaabane'),
      status: 'pending',
      directorProfile: { school: demoId('school2'), ...waiting(3) },
    },
    {
      _id: id.otherParent,
      role: 'parent',
      email: 's.mansouri@demo.invalid',
      ...names('Samir Mansouri'),
    },
  ].map((u) => ({ ...adult, ...u }));

  const pupils = Object.entries(PUPILS).flatMap(([cls, list]) =>
    list.map((name, i) => {
      const key = newParentKey();
      return {
        _id: pupilId(name),
        ...base,
        role: 'student',
        ...names(name),
        username: name === 'Yassine Ben Salah' ? 'student.demo' : `eleve.${cls.toLowerCase()}.${i}`,
        studentProfile: {
          grade: cls === '5A' ? 5 : 3,
          createdBy: cls === '5A' ? id.french : id.teacher,
          createdByRole: 'teacher',
          parentKeyEnc: key.enc,
          parentKeyHash: key.hash,
          parentKeyIssuedAt: new Date(now),
        },
      };
    }),
  );
  await UserModel.insertMany([...signIn, ...others, ...pupils]);
  await ParentLinkModel.insertMany([
    { parent: id.parent, student: id.yassine, via: 'key' },
    { parent: id.parent, student: id.amira, via: 'key' },
    { parent: id.otherParent, student: pupilId('Eya Mansouri'), via: 'key' },
  ]);
}

/* ------------------------------- Classes -------------------------------- */

const cls = {
  a3: demoId('class 3A'),
  b3: demoId('class 3B'),
  fr3: demoId('class 3A french'),
  a5: demoId('class 5A'),
  club: demoId('class club'),
};

/** The last school days (Sunday is off), newest first. */
function schoolDays(now: number, count: number) {
  const out: string[] = [];
  for (let t = now; out.length < count; t -= DAY) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

async function addClasses(now: number) {
  const common = {
    school: SCHOOL,
    schoolYear: currentSchoolYear(),
    visibility: 'private',
    joinMode: 'request',
  };
  const t = { ...common, teacher: id.teacher, grade: 3 };
  const f = { ...common, teacher: id.french, subjects: ['french'] };
  await ClassModel.insertMany([
    { ...t, _id: cls.a3, name: '3ème A', subjects: ['arabic', 'mathematics'] },
    { ...t, _id: cls.b3, name: '3ème B', subjects: ['arabic', 'mathematics'] },
    {
      ...t,
      _id: cls.club,
      name: 'Club de lecture',
      subjects: ['arabic'],
      visibility: 'public',
      description: 'Une histoire chaque mercredi. Ouvert à tous les élèves de 3e année.',
    },
    { ...f, _id: cls.fr3, name: 'Français 3ème A', grade: 3 },
    { ...f, _id: cls.a5, name: '5ème A', grade: 5 },
  ]);
  const members = (c: Types.ObjectId, list: readonly string[], addedBy: Types.ObjectId) =>
    list.map((n) => ({ class: c, student: pupilId(n), addedBy, via: 'teacher' }));
  await ClassMemberModel.insertMany([
    ...members(cls.a3, PUPILS['3A'], id.teacher),
    ...members(cls.b3, PUPILS['3B'], id.teacher),
    ...members(cls.club, PUPILS['3A'].slice(1, 6), id.teacher),
    ...members(cls.fr3, PUPILS['3A'], id.french),
    ...members(cls.a5, PUPILS['5A'], id.french),
  ]);
  await JoinRequestModel.insertMany([
    { class: cls.club, student: pupilId('Farah Guesmi'), message: 'J’adore les histoires !' },
    { class: cls.club, student: pupilId('Iyed Nasri') },
  ]);
  await AttendanceModel.insertMany(
    // Today is left open so a visitor can take attendance.
    schoolDays(now - DAY, 10).flatMap((date) =>
      (
        [
          [cls.a3, PUPILS['3A'], id.teacher],
          [cls.a5, PUPILS['5A'], id.french],
        ] as const
      ).map(([c, list, markedBy]) => ({
        class: c,
        date,
        markedBy,
        records: list.map((n) => {
          const x = chance(`${date}${n}`);
          return {
            student: pupilId(n),
            status: x < 0.05 ? 'absent' : x < 0.1 ? 'late' : 'present',
          };
        }),
      })),
    ),
  );
}

/* ------------------------------- Courses -------------------------------- */

async function addCourses(now: number) {
  const plan = [
    { c: COURSES.maths, teacher: id.teacher, grade: 3, classes: [cls.a3, cls.b3], done: 2 },
    { c: COURSES.arabic, teacher: id.teacher, grade: 3, classes: [cls.a3, cls.b3], done: 2 },
    { c: COURSES.french, teacher: id.french, grade: 5, classes: [cls.a5, cls.fr3], done: 1 },
  ];
  const lessons: object[] = [];
  const progress: object[] = [];
  const courses = plan.map(({ c, teacher, grade, classes, done }, ci) => {
    const course = demoId(`course ${c.key}`);
    const opened = new Date(now - (30 - ci * 5) * DAY);
    const ids: Types.ObjectId[] = [];
    const chapters = c.chapters.map((ch) => ({
      title: ch.title,
      lessons: ch.lessons.map((l) => {
        const _id = demoId(`lesson ${c.key} ${l.title}`);
        ids.push(_id);
        lessons.push({ _id, course, title: l.title, blocks: l.blocks });
        return _id;
      }),
    }));
    const pupils = c.key === 'french' ? [...PUPILS['3A'], ...PUPILS['5A']] : PUPILS['3A'];
    for (const n of pupils) {
      const mine =
        n === 'Yassine Ben Salah' ? done : Math.floor(chance(c.key + n) * (ids.length + 1));
      ids.slice(0, mine).forEach((lesson, i) =>
        progress.push({
          student: pupilId(n),
          course,
          lesson,
          completedAt: new Date(now - (12 - i * 2) * DAY),
        }),
      );
    }
    return {
      _id: course,
      teacher,
      school: SCHOOL,
      title: c.title,
      description: c.description,
      subject: c.subject,
      grade,
      classes,
      status: 'published',
      publishedAt: opened,
      notifiedAt: opened,
      createdAt: opened,
      chapters,
    };
  });
  await LessonModel.insertMany(lessons);
  await CourseModel.insertMany(courses);
  await LessonProgressModel.insertMany(progress);
}

/* ----------------------------- Assignments ------------------------------ */

/** A right answer, or a plausible wrong one. */
function answerTo(q: Question, right: boolean): Answer | undefined {
  switch (q.type) {
    case 'single': {
      const wrong = q.options.find((o) => o.id !== q.correct)!.id;
      return { type: 'single', choice: right ? q.correct : wrong };
    }
    case 'truefalse':
      return { type: 'truefalse', value: right ? q.correct : !q.correct };
    case 'numeric':
      return { type: 'numeric', value: right ? q.answer : q.answer + 5 };
    case 'short':
      return { type: 'short', text: right ? q.accepted[0]! : `${q.prompt.length} ?` };
    case 'blanks': {
      const gaps = [...q.text.matchAll(/\[\[([^\]|]+)/g)].map((m) => m[1]!);
      return { type: 'blanks', values: right ? gaps : gaps.map((g, i) => (i ? '' : g)) };
    }
    case 'matching': {
      const ids = q.pairs.map((x) => x.id);
      // Wrong: the last two are swapped.
      const picks = right ? ids : [...ids.slice(0, -2), ids.at(-1)!, ids.at(-2)!];
      return { type: 'matching', pairs: Object.fromEntries(ids.map((x, i) => [x, picks[i]!])) };
    }
    case 'ordering': {
      const ids = q.items.map((x) => x.id);
      return { type: 'ordering', order: right ? ids : [ids[1]!, ids[0]!, ...ids.slice(2)] };
    }
    case 'classification':
      return {
        type: 'classification',
        groups: Object.fromEntries(
          q.items.map((x, i) => [x.id, right || i ? x.category : q.categories.at(-1)!.id]),
        ),
      };
    default:
      return undefined;
  }
}

interface AssignmentPlan {
  key: string;
  title: string;
  kind: 'exercise' | 'homework' | 'quiz' | 'exam';
  subject: string;
  grade: number;
  teacher: Types.ObjectId;
  classes: Types.ObjectId[];
  course?: Types.ObjectId;
  questions: QuestionInput[];
  /** Days from now; negative is in the past. */
  opened: number;
  due: number;
  pupils: readonly string[];
  draft?: boolean;
  instructions?: string;
}

function assignmentPlans(): AssignmentPlan[] {
  const mine = { teacher: id.teacher, grade: 3, classes: [cls.a3] };
  const maths = { ...mine, subject: 'mathematics', course: demoId('course maths') };
  const arabic = { ...mine, subject: 'arabic', course: demoId('course arabic') };
  const french = {
    teacher: id.french,
    subject: 'french',
    grade: 5,
    course: demoId('course french'),
  };
  return [
    {
      ...maths,
      key: 'tables',
      title: 'اختبار جدول الضرب',
      kind: 'quiz',
      questions: QUESTIONS.tables,
      opened: -12,
      due: -9,
      pupils: PUPILS['3A'],
    },
    {
      ...arabic,
      key: 'verbs',
      title: 'تمرين: الفعل والفاعل',
      kind: 'exercise',
      questions: QUESTIONS.verbs,
      opened: -8,
      due: -4,
      pupils: PUPILS['3A'].slice(0, 11),
    },
    {
      ...arabic,
      key: 'writing',
      title: 'إنتاج كتابي: مدرستي',
      kind: 'homework',
      questions: QUESTIONS.writing,
      opened: -3,
      due: 2,
      pupils: PUPILS['3A'].slice(0, WRITINGS.length),
    },
    {
      ...maths,
      key: 'division',
      title: 'واجب منزلي: القسمة',
      kind: 'homework',
      questions: QUESTIONS.division,
      opened: -1,
      due: 4,
      // Yassine has not done this one: the visitor can.
      pupils: PUPILS['3A'].slice(2, 6),
    },
    {
      ...maths,
      key: 'exam',
      title: 'فرض مراقبة: الضرب والقسمة',
      kind: 'exam',
      questions: [...QUESTIONS.tables.slice(0, 3), { ...QUESTIONS.division[0]!, id: 'q9' }],
      opened: 0,
      due: 10,
      pupils: [],
      draft: true,
    },
    {
      ...french,
      key: 'animals',
      title: 'Quiz : les animaux de la ferme',
      kind: 'quiz',
      classes: [cls.a5, cls.fr3],
      questions: QUESTIONS.animals,
      opened: -10,
      due: -6,
      pupils: [...PUPILS['3A'], ...PUPILS['5A']],
    },
    {
      ...french,
      key: 'plural',
      title: 'Le pluriel des noms',
      kind: 'homework',
      classes: [cls.a5, cls.fr3],
      questions: QUESTIONS.plural,
      instructions: 'Relis la leçon « Le singulier et le pluriel » avant de commencer.',
      opened: -2,
      due: 5,
      pupils: PUPILS['5A'].slice(1, 5),
    },
  ];
}

async function addAssignments(now: number) {
  const plans = assignmentPlans();
  const assignments: object[] = [];
  const submissions: object[] = [];
  for (const a of plans) {
    const _id = demoId(`assignment ${a.key}`);
    const opened = new Date(now + a.opened * DAY);
    const dueAt = new Date(now + a.due * DAY);
    const questions = a.questions.map((q) => questionSchema.parse(q));
    assignments.push({
      _id,
      teacher: a.teacher,
      school: SCHOOL,
      course: a.course,
      kind: a.kind,
      title: a.title,
      instructions: a.instructions,
      subject: a.subject,
      grade: a.grade,
      classes: a.classes,
      questions,
      maxScore: 20,
      attempts: 1,
      showAnswers: 'after_submit',
      dueAt,
      createdAt: opened,
      ...(a.draft
        ? { status: 'draft' }
        : {
            status: 'published',
            publishedAt: opened,
            // Already announced: the job must not send these again.
            notifiedAt: opened,
            ...(a.due < 0 ? { dueSoonNotifiedAt: dueAt, missedNotifiedAt: dueAt } : {}),
          }),
    });
    a.pupils.forEach((name, i) => {
      const skill = 0.55 + chance(name) * 0.45;
      const answers: Record<string, Answer> = {};
      for (const q of questions) {
        const right = name === 'Yassine Ben Salah' || chance(`${a.key}${q.id}${name}`) < skill;
        const answer =
          q.type === 'long'
            ? ({ type: 'long', text: WRITINGS[i % WRITINGS.length]! } as const)
            : answerTo(q, right);
        if (answer) answers[q.id] = answer;
      }
      const scores = scoreAttempt(questions, answers);
      const total = totalScore(scores, 20);
      const end = Math.min(now - HOUR, dueAt.getTime() - HOUR);
      const at = opened.getTime() + (end - opened.getTime()) * (0.2 + chance(a.key + name) * 0.7);
      submissions.push({
        _id: demoId(`submission ${a.key} ${name}`),
        assignment: _id,
        student: pupilId(name),
        attempt: 1,
        status: 'submitted',
        startedAt: new Date(at - 15 * 60_000),
        submittedAt: new Date(at),
        answers,
        scores,
        points: total.points,
        maxPoints: total.maxPoints,
        score: total.score,
        pending: total.pending,
        ...(total.pending ? {} : { publishedAt: new Date(at) }),
      });
    });
  }
  await AssignmentModel.insertMany(assignments);
  await SubmissionModel.insertMany(submissions);
}

/* --------------------------- Walls and messages -------------------------- */

const HOME = demoId('home');
/** The wall is sorted by id, so these ids must rise in time order and stay below any new one. */
const POSTS = ['welcome', 'garden', 'book', 'waiting'] as const;
const postId = (key: (typeof POSTS)[number]) =>
  new Types.ObjectId(`6500000${POSTS.indexOf(key)}${String(demoId(`post ${key}`)).slice(0, 16)}`);
const PHOTO_POST = postId('garden');

async function addSocial(now: number) {
  await HomeModel.create({
    _id: HOME,
    teacher: id.teacher,
    school: SCHOOL,
    name: 'La vie de la 3ème',
    description: 'Nos projets, nos lectures et nos réussites.',
    classes: [cls.a3, cls.b3],
  });
  const post = (
    key: (typeof POSTS)[number],
    author: Types.ObjectId,
    text: string,
    days: number,
    extra = {},
  ) => ({
    _id: postId(key),
    home: HOME,
    author,
    text,
    status: 'approved',
    createdAt: new Date(now - days * DAY),
    ...extra,
  });
  const reactions = PUPILS['3A'].slice(1, 9).map((n, i) => ({
    post: i < 5 ? PHOTO_POST : postId('book'),
    user: pupilId(n),
    type: (['love', 'bravo', 'like', 'love', 'wow', 'like', 'love', 'like'] as const)[i]!,
  }));
  const count = (p: Types.ObjectId) => {
    const out: Record<string, number> = {};
    for (const r of reactions) if (r.post.equals(p)) out[r.type] = (out[r.type] ?? 0) + 1;
    return out;
  };
  await PostModel.insertMany([
    post(
      'welcome',
      id.teacher,
      'مرحبا بكم في فضاء القسم! هنا نشارك أعمالنا وأفكارنا الجميلة.',
      20,
      {
        pinned: true,
      },
    ),
    post('garden', id.teacher, 'زرعنا اليوم أزهارا في حديقة المدرسة. أحسنتم جميعا!', 5, {
      reactions: count(PHOTO_POST),
      commentCount: 2,
    }),
    post('book', id.yassine, 'قرأت قصّة «الأرنب والسلحفاة». أعجبتني كثيرا!', 3, {
      reactions: count(postId('book')),
      commentCount: 1,
    }),
    post(
      'waiting',
      pupilId('Lina Bouazizi'),
      'رسمت لوحة عن البحر. هل أستطيع أن أعرضها في القسم؟',
      0,
      {
        status: 'pending',
      },
    ),
  ]);
  const comment = (p: Types.ObjectId, author: Types.ObjectId, text: string) => ({
    post: p,
    home: HOME,
    author,
    text,
    status: 'approved',
  });
  await CommentModel.insertMany([
    comment(PHOTO_POST, pupilId('Nour Chebbi'), 'كان يوما رائعا!'),
    comment(PHOTO_POST, id.yassine, 'سأسقي الأزهار كلّ صباح.'),
    comment(postId('book'), id.teacher, 'أحسنت يا ياسين! احك لنا القصّة غدا.'),
  ]);
  await ReactionModel.insertMany(reactions);

  const talks = [
    {
      parent: id.parent,
      teacher: id.teacher,
      student: id.yassine,
      unread: { teacherUnread: 1 },
      lines: [
        ['p', 'Bonjour Madame, comment se passe le début du trimestre pour Yassine ?'],
        ['t', 'Bonjour ! Très bien : il participe beaucoup et maîtrise déjà la table de 5.'],
        ['p', 'Merci beaucoup. Y a-t-il des exercices à revoir ce week-end ?'],
      ],
    },
    {
      parent: id.parent,
      teacher: id.french,
      student: id.amira,
      unread: { parentUnread: 1 },
      lines: [
        ['p', 'Bonjour, Amira aimerait lire davantage en français. Un conseil ?'],
        ['t', 'Bonjour, je lui prêterai un petit livre de contes lundi. Bonne idée !'],
      ],
    },
    {
      parent: id.otherParent,
      teacher: id.teacher,
      student: pupilId('Eya Mansouri'),
      unread: { teacherUnread: 1 },
      lines: [['p', 'Bonjour, Eya sera absente demain matin pour un rendez-vous médical.']],
    },
  ] as const;
  await ConversationModel.insertMany(
    talks.map((k, i) => {
      const [who, body] = k.lines.at(-1)!;
      return {
        _id: demoId(`talk ${i}`),
        student: k.student,
        teacher: k.teacher,
        parent: k.parent,
        lastMessageAt: new Date(now - (i + 1) * 5 * HOUR),
        lastBody: body,
        lastSender: who === 'p' ? k.parent : k.teacher,
        ...k.unread,
      };
    }),
  );
  await MessageModel.insertMany(
    talks.flatMap((k, i) =>
      k.lines.map(([who, body], n) => ({
        conversation: demoId(`talk ${i}`),
        sender: who === 'p' ? k.parent : k.teacher,
        body,
        createdAt: new Date(now - (i + 1) * 5 * HOUR - (k.lines.length - 1 - n) * HOUR),
      })),
    ),
  );
}

async function addNews(now: number) {
  await AnnouncementModel.insertMany([
    {
      author: id.director,
      school: SCHOOL,
      classes: Object.values(cls),
      title: 'Journée portes ouvertes',
      body: 'Les parents sont les bienvenus samedi de 9 h à 12 h pour découvrir les projets des élèves.',
      schoolWide: true,
      createdAt: new Date(now - 4 * DAY),
    },
    {
      author: id.teacher,
      school: SCHOOL,
      classes: [cls.a3],
      title: 'Sortie à la médina',
      body: 'La sortie de la 3ème A aura lieu jeudi. Merci de prévoir une casquette, de l’eau et un goûter.',
      createdAt: new Date(now - DAY),
    },
  ]);
  const at = (hours: number) => new Date(now - hours * HOUR);
  const writing = `/app/assignments/${String(demoId('assignment writing'))}`;
  const eya = demoId('submission writing Eya Mansouri');
  await NotificationModel.insertMany([
    {
      user: id.yassine,
      type: 'assignment_published',
      params: { title: 'واجب منزلي: القسمة', teacherName: 'Amel Gharbi' },
      link: `/app/assignments/${String(demoId('assignment division'))}`,
      createdAt: at(24),
    },
    {
      user: id.parent,
      type: 'announcement',
      params: { title: 'Sortie à la médina', teacherName: 'Amel Gharbi' },
      link: '/app/announcements',
      createdAt: at(24),
    },
    {
      user: id.teacher,
      type: 'submission_to_grade',
      params: { title: 'إنتاج كتابي: مدرستي', studentName: 'Eya Mansouri' },
      link: `${writing}/attempts/${String(eya)}`,
      createdAt: at(6),
    },
    {
      user: id.teacher,
      type: 'join_request',
      params: { className: 'Club de lecture', studentName: 'Farah Guesmi' },
      link: `/app/classes/${String(cls.club)}`,
      createdAt: at(3),
    },
    {
      user: id.director,
      type: 'teacher_application',
      params: { teacherName: 'Nadia Ayari' },
      link: '/app/teachers',
      createdAt: at(24),
    },
    {
      user: id.admin,
      type: 'director_application',
      params: { teacherName: 'Ridha Chaabane' },
      link: '/app/directors',
      createdAt: at(72),
    },
  ]);
}

async function fill() {
  const now = Date.now();
  await addPeople(now);
  await addClasses(now);
  await addCourses(now);
  await addAssignments(now);
  await addSocial(now);
  await addNews(now);
  // Badges come from the records above, exactly as on the real platform.
  await syncRewards(String(id.yassine));
  await syncRewards(String(id.amira));
}

/* ------------------------------- Pictures -------------------------------- */

const svg = (body: string) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600" viewBox="0 0 1200 600">${body}</svg>`,
  );
const row = (n: number, draw: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => draw(i));

/** Simple drawings made of shapes only: the server may have no fonts. */
const ART = {
  dots: svg(
    `<rect width="1200" height="600" fill="#dbeafe"/>${row(21, (i) => `<circle cx="${150 + (i % 7) * 150}" cy="${180 + Math.floor(i / 7) * 120}" r="42" fill="${['#1d4ed8', '#fbbf24', '#fb7185'][Math.floor(i / 7)]}"/>`).join('')}`,
  ),
  books: svg(
    `<rect width="1200" height="600" fill="#fef3c7"/>${row(12, (i) => `<rect x="${180 + i * 72}" y="${170 + ((i * 37) % 60)}" width="58" height="${270 - ((i * 37) % 60)}" rx="8" fill="${['#1d4ed8', '#10b981', '#fb7185', '#f59e0b'][i % 4]}"/>`).join('')}<rect x="150" y="440" width="900" height="24" rx="12" fill="#92400e"/>`,
  ),
  meadow: svg(
    `<rect width="1200" height="600" fill="#bae6fd"/><circle cx="1000" cy="130" r="70" fill="#fbbf24"/><ellipse cx="350" cy="620" rx="700" ry="260" fill="#4ade80"/><ellipse cx="950" cy="640" rx="600" ry="240" fill="#22c55e"/>${row(8, (i) => `<g transform="translate(${130 + i * 130} ${430 + (i % 3) * 30})"><rect x="-4" width="8" height="80" fill="#15803d"/>${row(5, (k) => `<circle cx="${(24 * Math.cos((k * 2 * Math.PI) / 5)).toFixed(1)}" cy="${(24 * Math.sin((k * 2 * Math.PI) / 5)).toFixed(1)}" r="18" fill="${['#fb7185', '#ffffff', '#c084fc'][i % 3]}"/>`).join('')}<circle r="14" fill="#fbbf24"/></g>`).join('')}`,
  ),
};

/**
 * Covers and a wall photo. Runs after the server is listening: drawing is
 * slow on a small free server, and the demo is usable without it.
 */
export async function addDemoPictures() {
  try {
    const dots = await sharp(ART.dots).png().toBuffer();
    const books = await sharp(ART.books).png().toBuffer();
    const meadow = await sharp(ART.meadow).png().toBuffer();
    const cover = async (png: Buffer, by: Types.ObjectId) =>
      (await storeImage(png, 'cover', String(by)))._id;
    const set = (cover: Types.ObjectId) => ({ $set: { cover } });
    const covers = {
      dots: await cover(dots, id.teacher),
      books: await cover(books, id.teacher),
      meadow: await cover(meadow, id.french),
    };
    await CourseModel.updateOne({ _id: demoId('course maths') }, set(covers.dots));
    await CourseModel.updateOne({ _id: demoId('course arabic') }, set(covers.books));
    await CourseModel.updateOne({ _id: demoId('course french') }, set(covers.meadow));
    const photo = await HomeMediaModel.create({
      home: HOME,
      uploadedBy: id.teacher,
      post: PHOTO_POST,
      kind: 'image',
      mimeType: 'image/png',
      size: meadow.length,
      storageKey: await getStorage().put(meadow, 'image/png', 'home-media'),
      sha256: createHash('sha256').update(meadow).digest('hex'),
    });
    await PostModel.updateOne({ _id: PHOTO_POST }, { $set: { media: [photo._id] } });
  } catch (err) {
    logger.error({ err }, 'demo pictures failed');
  }
}
