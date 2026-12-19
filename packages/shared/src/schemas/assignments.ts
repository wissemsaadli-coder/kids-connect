import { z } from 'zod';
import { SUBJECT_CODES } from '../reference/subjects.js';
import { gradeSchema } from './classes.js';
import { objectIdSchema } from './common.js';

/**
 * Assignments: one engine for exercises, homework, quizzes and exams. An
 * assignment is a list of questions, each worth some points; the total is
 * scaled to the max score the teacher picks (10, 20 or any other).
 */

export const ASSIGNMENT_KINDS = ['exercise', 'homework', 'quiz', 'exam'] as const;
export type AssignmentKind = (typeof ASSIGNMENT_KINDS)[number];
export const ASSIGNMENT_STATUSES = ['draft', 'published'] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];
/** When students may see the correct answers of a submitted attempt. */
export const SHOW_ANSWERS = ['after_submit', 'after_due', 'never'] as const;
export type ShowAnswers = (typeof SHOW_ANSWERS)[number];

export const QUESTION_TYPES = [
  'single',
  'multiple',
  'truefalse',
  'short',
  'long',
  'image',
  'blanks',
  'matching',
  'ordering',
  'classification',
  'label',
  'hotspot',
  'numeric',
  'drawing',
  'audio',
  'file',
  'dictation',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
/** Types only a teacher can grade. Every other type is graded on submit. */
export const MANUAL_TYPES: readonly QuestionType[] = ['long', 'image', 'drawing', 'audio', 'file'];

export const MAX_QUESTIONS = 100;
export const MAX_ASSIGNMENT_CLASSES = 20;
export const MAX_ASSIGNMENT_STUDENTS = 200;
export const MAX_ATTEMPTS = 10;
export const MAX_ASSIGNMENT_MEDIA = 300;
/** Seconds after a time limit or due date in which a submit still counts (slow networks). */
export const SUBMIT_GRACE_SECONDS = 60;

/** Defaults per kind; the teacher can change every one of them. */
export const KIND_DEFAULTS: Record<
  AssignmentKind,
  {
    attempts: number;
    showAnswers: ShowAnswers;
    lateAllowed: boolean;
    autoRelease: boolean;
    maxScore: number;
  }
> = {
  exercise: {
    attempts: 3,
    showAnswers: 'after_submit',
    lateAllowed: true,
    autoRelease: true,
    maxScore: 10,
  },
  homework: {
    attempts: 1,
    showAnswers: 'after_due',
    lateAllowed: true,
    autoRelease: true,
    maxScore: 10,
  },
  quiz: {
    attempts: 1,
    showAnswers: 'after_due',
    lateAllowed: false,
    autoRelease: true,
    maxScore: 10,
  },
  exam: { attempts: 1, showAnswers: 'never', lateAllowed: false, autoRelease: false, maxScore: 20 },
};

// ---- Media --------------------------------------------------------------------------------

/** Files on questions (prompts) and in answers (drawings, recordings, photos of paper work). */
export const ASSIGNMENT_MEDIA_KINDS = ['image', 'audio', 'video', 'file'] as const;
export type AssignmentMediaKind = (typeof ASSIGNMENT_MEDIA_KINDS)[number];
export const ASSIGNMENT_MEDIA_MIME: Record<AssignmentMediaKind, readonly string[]> = {
  image: ['image/jpeg', 'image/png', 'image/webp'],
  // Browsers record audio as WebM (Chrome, Firefox) or MP4 (Safari); both are
  // detected as video containers, so they are accepted for audio too.
  audio: [
    'audio/mpeg',
    'audio/ogg',
    'audio/wav',
    'audio/x-wav',
    'audio/webm',
    'audio/mp4',
    'audio/x-m4a',
    'video/webm',
    'video/mp4',
  ],
  video: ['video/mp4', 'video/webm'],
  file: ['application/pdf'],
};
export const ASSIGNMENT_MEDIA_MAX_BYTES: Record<AssignmentMediaKind, number> = {
  image: 5 * 1024 * 1024,
  audio: 10 * 1024 * 1024,
  video: 50 * 1024 * 1024,
  file: 10 * 1024 * 1024,
};
/** What a question prompt may carry. */
export const PROMPT_MEDIA_KINDS = ['image', 'audio', 'video'] as const;
/** What each upload answer accepts. */
export const ANSWER_MEDIA_KINDS: Record<'drawing' | 'audio' | 'file', AssignmentMediaKind[]> = {
  drawing: ['image'],
  audio: ['audio'],
  file: ['image', 'file'],
};

// ---- Questions ------------------------------------------------------------------------------

/** Short ids the builder makes for options, items and spots. */
export const itemIdSchema = z.string().regex(/^[a-z0-9]{1,12}$/, 'Invalid id');
const shortText = z.string().trim().min(1).max(300);
const percent = z.number().min(0).max(100);

const base = {
  id: itemIdSchema,
  prompt: z.string().trim().max(2000).default(''),
  /** Optional image, audio or video shown with the question. */
  media: objectIdSchema.optional(),
  points: z.number().min(0.5).max(100).multipleOf(0.5),
};

const option = z.object({ id: itemIdSchema, text: shortText });

function uniqueIds(items: { id: string }[]) {
  return new Set(items.map((i) => i.id)).size === items.length;
}

export const questionSchema = z
  .discriminatedUnion('type', [
    z.object({
      ...base,
      type: z.literal('single'),
      options: z.array(option).min(2).max(10),
      correct: itemIdSchema,
    }),
    z.object({
      ...base,
      type: z.literal('multiple'),
      options: z.array(option).min(2).max(10),
      correct: z.array(itemIdSchema).min(1).max(10),
      /** Points for each right pick, minus each wrong pick, instead of all or nothing. */
      partialCredit: z.boolean().default(false),
    }),
    z.object({ ...base, type: z.literal('truefalse'), correct: z.boolean() }),
    z.object({
      ...base,
      type: z.literal('short'),
      accepted: z.array(z.string().trim().min(1).max(200)).min(1).max(10),
      caseSensitive: z.boolean().default(false),
    }),
    z.object({ ...base, type: z.literal('long') }),
    z.object({ ...base, type: z.literal('image'), media: objectIdSchema }),
    z.object({
      ...base,
      type: z.literal('blanks'),
      /** Text with gaps written as [[answer]] or [[answer|other accepted]]. */
      text: z
        .string()
        .trim()
        .min(1)
        .max(3000)
        .refine((t) => {
          const n = blankAnswers(t).length;
          return n >= 1 && n <= 20;
        }, 'Write between 1 and 20 gaps as [[answer]]'),
      mode: z.enum(['typed', 'bank']).default('typed'),
      /** Extra wrong words for the word bank. */
      distractors: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
    }),
    z.object({
      ...base,
      type: z.literal('matching'),
      pairs: z
        .array(z.object({ id: itemIdSchema, left: shortText, right: shortText }))
        .min(2)
        .max(12),
    }),
    z.object({
      ...base,
      type: z.literal('ordering'),
      /** Items in the right order. */
      items: z.array(option).min(2).max(15),
    }),
    z.object({
      ...base,
      type: z.literal('classification'),
      categories: z.array(option).min(2).max(6),
      items: z
        .array(z.object({ id: itemIdSchema, text: shortText, category: itemIdSchema }))
        .min(2)
        .max(20),
    }),
    z.object({
      ...base,
      type: z.literal('label'),
      media: objectIdSchema,
      /** Spots on the image (in % of its size) and the label that belongs on each. */
      spots: z
        .array(z.object({ id: itemIdSchema, x: percent, y: percent, label: shortText }))
        .min(2)
        .max(12),
    }),
    z.object({
      ...base,
      type: z.literal('hotspot'),
      media: objectIdSchema,
      /** Right areas as circles, in % of the image width. */
      regions: z
        .array(z.object({ x: percent, y: percent, r: z.number().min(1).max(50) }))
        .min(1)
        .max(6),
    }),
    z.object({
      ...base,
      type: z.literal('numeric'),
      answer: z.number().finite(),
      tolerance: z.number().min(0).max(1_000_000).default(0),
    }),
    z.object({ ...base, type: z.literal('drawing') }),
    z.object({ ...base, type: z.literal('audio') }),
    z.object({ ...base, type: z.literal('file') }),
    z.object({
      ...base,
      type: z.literal('dictation'),
      /** The recording students listen to. */
      media: objectIdSchema,
      /** What is said, used for automatic word-by-word grading. */
      text: z.string().trim().min(1).max(2000),
    }),
  ])
  .superRefine((q, ctx) => {
    const fail = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (q.type === 'single' || q.type === 'multiple') {
      if (!uniqueIds(q.options)) fail('options', 'Options need different ids');
      const ids = new Set(q.options.map((o) => o.id));
      const correct = q.type === 'single' ? [q.correct] : q.correct;
      if (!correct.every((c) => ids.has(c)))
        fail('correct', 'Pick a right answer from the options');
      if (q.type === 'multiple' && new Set(q.correct).size !== q.correct.length)
        fail('correct', 'Duplicate right answer');
    }
    if (q.type === 'matching' && !uniqueIds(q.pairs)) fail('pairs', 'Pairs need different ids');
    if (q.type === 'ordering' && !uniqueIds(q.items)) fail('items', 'Items need different ids');
    if (q.type === 'label' && !uniqueIds(q.spots)) fail('spots', 'Spots need different ids');
    if (q.type === 'classification') {
      if (!uniqueIds(q.categories) || !uniqueIds(q.items)) fail('items', 'Duplicate id');
      const cats = new Set(q.categories.map((c) => c.id));
      if (!q.items.every((i) => cats.has(i.category)))
        fail('items', 'Every item needs one of the groups');
    }
  });
export type Question = z.infer<typeof questionSchema>;
export type QuestionInput = z.input<typeof questionSchema>;
export type QuestionOf<T extends QuestionType> = Extract<Question, { type: T }>;

export const saveQuestionsSchema = z.object({
  questions: z
    .array(questionSchema)
    .max(MAX_QUESTIONS)
    .refine(uniqueIds, 'Questions need different ids'),
});
export type SaveQuestionsInput = z.infer<typeof saveQuestionsSchema>;

/** The accepted answers of each [[gap]] in a fill-in-the-blanks text. */
export function blankAnswers(text: string): string[][] {
  return [...text.matchAll(/\[\[([^[\]]{1,120})\]\]/g)].map((m) =>
    m[1]!
      .split('|')
      .map((a) => a.trim())
      .filter(Boolean),
  );
}

/** The text split around its gaps: parts.length === gaps + 1. */
export function blankParts(text: string): string[] {
  return text.split(/\[\[[^[\]]{1,120}\]\]/g);
}

// ---- Answers --------------------------------------------------------------------------------

const answerText = z.string().max(10_000);
export const answerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('single'), choice: itemIdSchema }),
  z.object({ type: z.literal('multiple'), choices: z.array(itemIdSchema).max(10) }),
  z.object({ type: z.literal('truefalse'), value: z.boolean() }),
  z.object({ type: z.literal('short'), text: z.string().max(200) }),
  z.object({ type: z.literal('long'), text: answerText }),
  z.object({ type: z.literal('image'), text: answerText }),
  z.object({ type: z.literal('blanks'), values: z.array(z.string().max(120)).max(20) }),
  z.object({
    type: z.literal('matching'),
    /** Left pair id -> the pair id whose right side the student picked. */
    pairs: z.record(itemIdSchema, itemIdSchema),
  }),
  z.object({ type: z.literal('ordering'), order: z.array(itemIdSchema).max(15) }),
  z.object({
    type: z.literal('classification'),
    /** Item id -> category id. */
    groups: z.record(itemIdSchema, itemIdSchema),
  }),
  z.object({
    type: z.literal('label'),
    /** Spot id -> the spot id whose label the student put there. */
    labels: z.record(itemIdSchema, itemIdSchema),
  }),
  z.object({ type: z.literal('hotspot'), x: percent, y: percent }),
  z.object({ type: z.literal('numeric'), value: z.number().finite() }),
  z.object({ type: z.literal('drawing'), media: objectIdSchema }),
  z.object({ type: z.literal('audio'), media: objectIdSchema }),
  z.object({ type: z.literal('file'), media: objectIdSchema }),
  z.object({ type: z.literal('dictation'), text: z.string().max(2000) }),
]);
export type Answer = z.infer<typeof answerSchema>;
export type AnswerOf<T extends QuestionType> = Extract<Answer, { type: T }>;

export const saveAnswersSchema = z.object({
  answers: z
    .record(itemIdSchema, answerSchema)
    .refine((a) => Object.keys(a).length <= MAX_QUESTIONS, 'Too many answers'),
});
export type SaveAnswersInput = z.infer<typeof saveAnswersSchema>;

// ---- Assignment settings ---------------------------------------------------------------------

const nullableDate = z.iso.datetime({ offset: true }).nullable();

const assignmentFields = {
  title: z.string().trim().min(2).max(120),
  instructions: z.string().trim().max(2000).optional(),
  kind: z.enum(ASSIGNMENT_KINDS),
  subject: z.enum(SUBJECT_CODES as [string, ...string[]]),
  grade: gradeSchema,
  /** Whole classes, and/or single students of the teacher's classes. */
  classes: z.array(objectIdSchema).max(MAX_ASSIGNMENT_CLASSES),
  students: z.array(objectIdSchema).max(MAX_ASSIGNMENT_STUDENTS),
  /** The course this belongs to, if any. */
  course: objectIdSchema.nullable(),
};

function hasTarget(v: { classes?: string[]; students?: string[] }) {
  return (v.classes?.length ?? 0) + (v.students?.length ?? 0) > 0;
}

export const createAssignmentSchema = z
  .object({
    ...assignmentFields,
    classes: assignmentFields.classes.default([]),
    students: assignmentFields.students.default([]),
    course: assignmentFields.course.optional(),
  })
  .refine(hasTarget, { message: 'Pick at least one class or student', path: ['classes'] });
export type CreateAssignmentInput = z.infer<typeof createAssignmentSchema>;

export const updateAssignmentSchema = z
  .object({
    ...assignmentFields,
    status: z.enum(ASSIGNMENT_STATUSES),
    publishAt: nullableDate,
    dueAt: nullableDate,
    /** Minutes from the start of an attempt; null = no limit. */
    timeLimit: z.number().int().min(1).max(300).nullable(),
    attempts: z.number().int().min(1).max(MAX_ATTEMPTS),
    /** 1 to 100: 10 and 20 are the usual Tunisian scales. */
    maxScore: z.number().min(1).max(100).multipleOf(0.5),
    showAnswers: z.enum(SHOW_ANSWERS),
    lateAllowed: z.boolean(),
    /** Show automatic scores at once; otherwise the teacher publishes results. */
    autoRelease: z.boolean(),
    shuffleQuestions: z.boolean(),
  })
  .partial()
  .refine((v) => v.classes === undefined || v.students === undefined || hasTarget(v), {
    message: 'Pick at least one class or student',
    path: ['classes'],
  });
export type UpdateAssignmentInput = z.infer<typeof updateAssignmentSchema>;

export const listAssignmentsQuerySchema = z.object({
  classId: objectIdSchema.optional(),
  courseId: objectIdSchema.optional(),
  /** Parents: the linked child whose assignments to list. */
  child: objectIdSchema.optional(),
});

/** Teacher grading: points per question (overrides the automatic score) and a comment. */
export const gradeSubmissionSchema = z.object({
  scores: z.record(itemIdSchema, z.number().min(0).max(100).nullable()),
  feedback: z.string().trim().max(3000).optional(),
  publish: z.boolean().default(false),
});
export type GradeSubmissionInput = z.infer<typeof gradeSubmissionSchema>;

// ---- Grading ----------------------------------------------------------------------------------

/** Lower case, no Arabic short vowels, no extra spaces or end punctuation. */
export function normalizeAnswer(s: string, caseSensitive = false) {
  let t = s
    .normalize('NFKC')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // tashkeel and tatweel
    .replace(/[أإآ]/g, 'ا')
    .replace(/\s+/g, ' ')
    .trim();
  // A loop rather than /[…]+$/, which is slow on long runs of punctuation (ReDoS).
  let end = t.length;
  while (end > 0 && '.!?؟,،;:'.includes(t[end - 1]!)) end--;
  t = t.slice(0, end).trim();
  if (!caseSensitive) t = t.toLocaleLowerCase('fr');
  return t;
}

function wordsOf(s: string) {
  return normalizeAnswer(s)
    .replace(/[.!?؟,،;:«»"“”()]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Share of the expected words written in the right order (longest common subsequence). */
export function wordAccuracy(expected: string, written: string): number {
  const a = wordsOf(expected);
  const b = wordsOf(written);
  if (!a.length) return 0;
  const dp: number[] = new Array<number>(b.length + 1).fill(0);
  for (const wa of a) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = wa === b[j - 1] ? prev + 1 : Math.max(dp[j]!, dp[j - 1]!);
      prev = tmp;
    }
  }
  // Extra words count against the student too.
  return dp[b.length]! / Math.max(a.length, b.length);
}

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Points rounded down to the nearest quarter point, so partial credit stays readable. */
const quarter = (n: number) => Math.floor(n * 4 + 1e-9) / 4;

function share(right: number, total: number, points: number) {
  return total ? quarter((Math.max(0, right) / total) * points) : 0;
}

/**
 * Points for one answer, or null when only a teacher can grade it.
 * An answer of another type, or none, gets 0.
 */
export function gradeAnswer(q: Question, a: Answer | undefined): number | null {
  if (MANUAL_TYPES.includes(q.type)) return null;
  if (!a || a.type !== q.type) return 0;
  const p = q.points;
  switch (q.type) {
    case 'single':
      return (a as AnswerOf<'single'>).choice === q.correct ? p : 0;
    case 'truefalse':
      return (a as AnswerOf<'truefalse'>).value === q.correct ? p : 0;
    case 'multiple': {
      const picked = new Set((a as AnswerOf<'multiple'>).choices);
      const correct = new Set(q.correct);
      const right = [...picked].filter((c) => correct.has(c)).length;
      const wrong = picked.size - right;
      if (!q.partialCredit) return right === correct.size && wrong === 0 ? p : 0;
      return share(right - wrong, correct.size, p);
    }
    case 'short': {
      const t = normalizeAnswer((a as AnswerOf<'short'>).text, q.caseSensitive);
      return q.accepted.some((acc) => normalizeAnswer(acc, q.caseSensitive) === t) ? p : 0;
    }
    case 'numeric': {
      const v = (a as AnswerOf<'numeric'>).value;
      return Math.abs(v - q.answer) <= q.tolerance + 1e-9 ? p : 0;
    }
    case 'blanks': {
      const gaps = blankAnswers(q.text);
      const values = (a as AnswerOf<'blanks'>).values;
      const right = gaps.filter((acc, i) => {
        const v = normalizeAnswer(values[i] ?? '');
        return v !== '' && acc.some((x) => normalizeAnswer(x) === v);
      }).length;
      return share(right, gaps.length, p);
    }
    case 'matching': {
      const pairs = (a as AnswerOf<'matching'>).pairs;
      const right = q.pairs.filter((pr) => pairs[pr.id] === pr.id).length;
      return share(right, q.pairs.length, p);
    }
    case 'ordering': {
      const order = (a as AnswerOf<'ordering'>).order;
      const right = q.items.filter((it, i) => order[i] === it.id).length;
      return share(right, q.items.length, p);
    }
    case 'classification': {
      const groups = (a as AnswerOf<'classification'>).groups;
      const right = q.items.filter((it) => groups[it.id] === it.category).length;
      return share(right, q.items.length, p);
    }
    case 'label': {
      const labels = (a as AnswerOf<'label'>).labels;
      const right = q.spots.filter((s) => labels[s.id] === s.id).length;
      return share(right, q.spots.length, p);
    }
    case 'hotspot': {
      const { x, y } = a as AnswerOf<'hotspot'>;
      return q.regions.some((r) => Math.hypot(x - r.x, y - r.y) <= r.r) ? p : 0;
    }
    case 'dictation': {
      const acc = wordAccuracy(q.text, (a as AnswerOf<'dictation'>).text);
      return quarter(acc * p);
    }
    default:
      return null;
  }
}

export interface QuestionScore {
  /** Automatic points, or null when a teacher has to grade it. */
  auto: number | null;
  /** Points the teacher gave, which win over the automatic ones. */
  manual?: number | null;
  max: number;
}

/** Totals for a set of question scores, scaled to the assignment's max score. */
export function totalScore(scores: Record<string, QuestionScore>, maxScore: number) {
  let points = 0;
  let max = 0;
  let pending = 0;
  for (const s of Object.values(scores)) {
    max += s.max;
    const v = s.manual ?? s.auto;
    if (typeof v !== 'number') pending++;
    else points += Math.min(v, s.max);
  }
  return {
    points: round2(points),
    maxPoints: round2(max),
    /** Questions a teacher still has to grade. */
    pending,
    score: max ? round2((points / max) * maxScore) : 0,
  };
}

// ---- What students see -------------------------------------------------------------------------

/** A small seeded PRNG, so a student sees the same shuffled order every time. */
export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    const j = (h >>> 0) % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Shuffles, but never hands back the original order (which would give the answer away). */
function shuffleApart<T extends { id: string }>(items: readonly T[], seed: string): T[] {
  const out = seededShuffle(items, seed);
  if (out.length > 1 && out.every((it, i) => it.id === items[i]!.id)) out.push(out.shift()!);
  return out;
}

/** A question as a student sees it while answering: no right answers in it. */
export type StudentQuestion =
  | { type: 'single' | 'multiple'; options: { id: string; text: string }[] }
  | { type: 'truefalse' | 'short' | 'long' | 'image' | 'numeric' | 'drawing' | 'audio' | 'file' }
  | { type: 'dictation' }
  | { type: 'blanks'; parts: string[]; bank?: string[] }
  | {
      type: 'matching';
      left: { id: string; text: string }[];
      right: { id: string; text: string }[];
    }
  | { type: 'ordering'; items: { id: string; text: string }[] }
  | {
      type: 'classification';
      categories: { id: string; text: string }[];
      items: { id: string; text: string }[];
    }
  | {
      type: 'label';
      spots: { id: string; x: number; y: number }[];
      labels: { id: string; text: string }[];
    }
  | { type: 'hotspot' };

export function studentQuestion(
  q: Question,
  seed: string,
): StudentQuestion & { id: string; prompt: string; points: number } {
  const common = { id: q.id, prompt: q.prompt, points: q.points };
  const s = `${seed}:${q.id}`;
  switch (q.type) {
    case 'single':
    case 'multiple':
      return {
        ...common,
        type: q.type,
        options: q.options.map((o) => ({ id: o.id, text: o.text })),
      };
    case 'blanks': {
      const gaps = blankAnswers(q.text);
      return {
        ...common,
        type: 'blanks',
        parts: blankParts(q.text),
        bank:
          q.mode === 'bank'
            ? seededShuffle([...gaps.map((g) => g[0]!), ...q.distractors], s)
            : undefined,
      };
    }
    case 'matching':
      return {
        ...common,
        type: 'matching',
        left: q.pairs.map((p) => ({ id: p.id, text: p.left })),
        right: shuffleApart(
          q.pairs.map((p) => ({ id: p.id, text: p.right })),
          s,
        ),
      };
    case 'ordering':
      return { ...common, type: 'ordering', items: shuffleApart(q.items, s) };
    case 'classification':
      return {
        ...common,
        type: 'classification',
        categories: q.categories,
        items: seededShuffle(
          q.items.map((i) => ({ id: i.id, text: i.text })),
          s,
        ),
      };
    case 'label':
      return {
        ...common,
        type: 'label',
        spots: q.spots.map((p) => ({ id: p.id, x: p.x, y: p.y })),
        labels: seededShuffle(
          q.spots.map((p) => ({ id: p.id, text: p.label })),
          s,
        ),
      };
    default:
      return { ...common, type: q.type } as StudentQuestion & {
        id: string;
        prompt: string;
        points: number;
      };
  }
}
