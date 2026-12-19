import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { AssignmentSummary } from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Badge, Button, Card, PageLoader } from '../../components/ui';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { StatusBadge } from '../courses/parts';
import { AssignmentForm, KIND_ICONS } from './AssignmentForm';

export function useDate() {
  const { i18n } = useTranslation();
  return (d: string | Date) =>
    new Date(d).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Where a student stands on one assignment, as a coloured badge. */
export function StudentState({ a }: { a: AssignmentSummary }) {
  const { t } = useTranslation();
  const m = a.mine;
  if (!m) return null;
  if (m.inProgress) return <Badge tone="blue">{t('asg.state.in_progress')}</Badge>;
  if (m.score !== undefined)
    return <Badge tone="green">{t('asg.state.scored', { score: m.score, max: a.maxScore })}</Badge>;
  if (m.awaitingResult) return <Badge tone="amber">{t('asg.state.waiting')}</Badge>;
  if (a.dueAt && new Date(a.dueAt) < new Date() && !m.submitted)
    return <Badge tone="red">{t('asg.state.late')}</Badge>;
  return <Badge tone="slate">{t('asg.state.todo')}</Badge>;
}

export function AssignmentCard({ a, to }: { a: AssignmentSummary; to: string }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const date = useDate();
  const overdue = a.dueAt && new Date(a.dueAt) < new Date();
  return (
    <Link
      to={to}
      className="flex h-full flex-col gap-2 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-100 transition hover:ring-brand-300"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm font-bold text-brand-700">
          {KIND_ICONS[a.kind]} {t('asg.kinds.' + a.kind)} · {labels.subject(a.subject)}
        </span>
        {a.mine ? <StudentState a={a} /> : <StatusBadge c={a} />}
      </div>
      <h3 dir="auto" className="text-xl font-black">
        {a.title}
      </h3>
      <p className="text-sm text-slate-600">
        {t('asg.question_count', { count: a.questionCount })}
        {a.timeLimit ? ` · ⏱️ ${t('asg.minutes', { count: a.timeLimit })}` : ''}
      </p>
      {a.dueAt && (
        <p className={cn('text-sm font-semibold', overdue ? 'text-rose-700' : 'text-slate-700')}>
          📅 {t('asg.due', { date: date(a.dueAt) })}
        </p>
      )}
      {a.toGrade !== undefined && (
        <p className="mt-auto flex flex-wrap gap-2 pt-1 text-sm">
          <Badge tone="blue">{t('asg.submitted_count', { count: a.submitted ?? 0 })}</Badge>
          {a.toGrade > 0 && (
            <Badge tone="amber">{t('asg.to_grade_count', { count: a.toGrade })}</Badge>
          )}
        </p>
      )}
    </Link>
  );
}

/** Teachers manage their assignments; students see what to do and what is done. */
export default function Assignments() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [creating, setCreating] = useState(params.has('new'));
  const isTeacher = user?.role === 'teacher';
  const isStudent = user?.role === 'student';
  const list = useQuery({
    queryKey: ['assignments', 'list'],
    queryFn: () => api<{ items: AssignmentSummary[] }>('/assignments'),
  });

  if (list.isPending) return <PageLoader />;
  const items = list.data?.items ?? [];
  const todo = items.filter((a) => a.mine && !a.mine.submitted);
  const done = items.filter((a) => a.mine && a.mine.submitted);

  const grid = (xs: AssignmentSummary[]) => (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {xs.map((a) => (
        <li key={a.id}>
          <AssignmentCard a={a} to={`/app/assignments/${a.id}`} />
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black">{isStudent ? t('asg.my_work') : t('asg.title')}</h1>
        {isTeacher && !creating && (
          <Button variant="sun" size="lg" onClick={() => setCreating(true)}>
            ➕ {t('asg.new')}
          </Button>
        )}
      </div>
      {list.error && <Alert>{errorMessage(t, list.error)}</Alert>}
      {creating && (
        <Card>
          <h2 className="mb-4 text-xl font-black">{t('asg.new')}</h2>
          <AssignmentForm
            courseId={params.get('course') ?? undefined}
            onCancel={() => setCreating(false)}
            onSaved={(a) => navigate(`/app/assignments/${a.id}/questions`)}
          />
        </Card>
      )}

      {items.length === 0 ? (
        <Card className="text-center text-slate-600">
          <p className="text-4xl" aria-hidden>
            🧩
          </p>
          <p className="mt-2">
            {isTeacher
              ? t('asg.empty_teacher')
              : isStudent
                ? t('asg.empty_student')
                : t('asg.empty')}
          </p>
        </Card>
      ) : isStudent ? (
        <>
          <section className="flex flex-col gap-3">
            <h2 className="text-xl font-black">📌 {t('asg.to_do')}</h2>
            {todo.length ? grid(todo) : <p className="text-slate-600">🎉 {t('asg.all_done')}</p>}
          </section>
          {done.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="text-xl font-black">✅ {t('asg.done')}</h2>
              {grid(done)}
            </section>
          )}
        </>
      ) : (
        grid(items)
      )}
    </div>
  );
}
