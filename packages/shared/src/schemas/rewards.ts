/**
 * Badges and points, to encourage young students. Everything is computed on
 * the server from what the student actually did (lessons finished, work
 * handed in, published marks, approved Home posts), so nothing can be farmed
 * by repeating an action: each lesson, assignment or post counts once.
 */
export const POINTS = {
  lesson: 5,
  submission: 10,
  goodGrade: 10,
  perfectGrade: 10,
  post: 3,
} as const;

/** A published mark at or above this share of the maximum is a good grade. */
export const GOOD_GRADE_RATIO = 0.8;
export const POINTS_PER_LEVEL = 100;

export type RewardStat =
  'lessons' | 'submissions' | 'goodGrades' | 'perfectGrades' | 'coursesDone' | 'posts' | 'points';

export interface BadgeDef {
  code: string;
  icon: string;
  stat: RewardStat;
  /** Earned when the stat reaches this number. */
  goal: number;
}

export const BADGES: readonly BadgeDef[] = [
  { code: 'first_lesson', icon: '📖', stat: 'lessons', goal: 1 },
  { code: 'reader_10', icon: '📚', stat: 'lessons', goal: 10 },
  { code: 'reader_50', icon: '🦉', stat: 'lessons', goal: 50 },
  { code: 'first_work', icon: '✏️', stat: 'submissions', goal: 1 },
  { code: 'worker_10', icon: '🐝', stat: 'submissions', goal: 10 },
  { code: 'good_grade', icon: '⭐', stat: 'goodGrades', goal: 1 },
  { code: 'star_5', icon: '🌟', stat: 'goodGrades', goal: 5 },
  { code: 'perfect', icon: '💯', stat: 'perfectGrades', goal: 1 },
  { code: 'course_done', icon: '🎓', stat: 'coursesDone', goal: 1 },
  { code: 'first_post', icon: '🎨', stat: 'posts', goal: 1 },
  { code: 'points_100', icon: '🚀', stat: 'points', goal: 100 },
  { code: 'points_500', icon: '🏆', stat: 'points', goal: 500 },
] as const;
export const BADGE_CODES = BADGES.map((b) => b.code);

export function levelOf(points: number) {
  const level = Math.floor(points / POINTS_PER_LEVEL) + 1;
  return {
    level,
    levelStart: (level - 1) * POINTS_PER_LEVEL,
    nextLevelAt: level * POINTS_PER_LEVEL,
  };
}

export interface RewardStats {
  lessons: number;
  submissions: number;
  goodGrades: number;
  perfectGrades: number;
  coursesDone: number;
  posts: number;
}

export interface RewardSummary {
  student: { id: string; firstName: string; lastName: string };
  points: number;
  level: number;
  levelStart: number;
  nextLevelAt: number;
  stats: RewardStats;
  badges: { code: string; earnedAt: string }[];
}

export interface ClassRewardRow {
  student: { id: string; firstName: string; lastName: string };
  points: number;
  level: number;
  badges: string[];
}
