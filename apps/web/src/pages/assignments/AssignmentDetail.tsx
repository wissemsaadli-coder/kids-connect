import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SHOW_ANSWERS, type ShowAnswers } from '@kc/shared';
import { api } from '../../api/client';
import type {
  AssignmentDetail as Detail,
  AssignmentStudentDetail,
  AssignmentTeacherDetail,
  AttemptSummary,
  StudentAttempt,
  SubmissionRow,
} from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { Alert, Badge, Button, Card, Input, PageLoader, Select } from '../../components/ui';
import { fraction, isolate } from '../../lib/bidi';
import { errorMessage } from '../../lib/errors';
import { ConfirmButton, toLocalInput } from '../courses/CourseDetail';
import { StatusBadge } from '../courses/parts';
import { AssignmentForm, KIND_ICONS } from './AssignmentForm';
import { useDate } from './Assignments';
import { TYPE_ICONS } from './QuestionEditor';

type Teacher = AssignmentTeacherDetail;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-2 last:border-0">
      <dt className="text-slate-600">{label}</dt>
      <dd className="font-bold">{children}</dd>
    </div>
  );
}

/** Publishing, dates, time limit, attempts, scale and when answers are shown. */
function SettingsPanel({ a, onChanged }: { a: Teacher; onChanged: (a: Teacher) => void }) {
  const { t } = useTranslation();
  const date = useDate();
  const [due, setDue] = useState(a.dueAt ? toLocalInput(a.dueAt) : '');
  const [publishAt, setPublishAt] = useState(a.publishAt ? toLocalInput(a.publishAt) : '');
  const [timeLimit, setTimeLimit] = useState(a.timeLimit ? String(a.timeLimit) : '');
  const [attempts, setAttempts] = useState(a.attempts);
  const [maxScore, setMaxScore] = useState(String(a.maxScore));
  const [showAnswers, setShowAnswers] = useState<ShowAnswers>(a.showAnswers);
  const [lateAllowed, setLateAllowed] = useState(a.lateAllowed);
  const [autoRelease, setAutoRelease] = useState(a.autoRelease);
  const [shuffle, setShuffle] = useState(a.shuffleQuestions);
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ assignment: Teacher }>(`/assignments/${a.id}`, { method: 'PATCH', body }),
    onSuccess: (r) => onChanged(r.assignment),
  });
  const limit = timeLimit.trim() ? Number(timeLimit) : null;
  const score = Number(maxScore.replace(',', '.'));
  const valid =
    (limit === null || (Number.isInteger(limit) && limit >= 1 && limit <= 300)) &&
    score >= 1 &&
    score <= 100 &&
    Number.isInteger(score * 2);
  const settings = {
    dueAt: due ? new Date(due).toISOString() : null,
    timeLimit: limit,
    attempts,
    maxScore: score,
    showAnswers,
    lateAllowed,
    autoRelease,
    shuffleQuestions: shuffle,
  };
  const check = (on: boolean, set: (v: boolean) => void, label: string) => (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 font-semibold">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => set(e.target.checked)}
        className="size-5 accent-brand-700"
      />
      {label}
    </label>
  );

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-black">⚙️ {t('asg.settings')}</h2>
        <StatusBadge c={a} />
      </div>
      {save.error && <Alert>{errorMessage(t, save.error)}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1 font-semibold text-slate-700">
          📅 {t('asg.due_label')}
          <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
          <span className="text-sm font-normal text-slate-500">{t('asg.due_hint')}</span>
        </label>
        <label className="flex flex-col gap-1 font-semibold text-slate-700">
          ⏱️ {t('asg.time_limit')}
          <Input
            inputMode="numeric"
            dir="ltr"
            value={timeLimit}
            placeholder={t('asg.no_limit')}
            onChange={(e) => setTimeLimit(e.target.value.replace(/\D/g, ''))}
          />
          <span className="text-sm font-normal text-slate-500">{t('asg.time_limit_hint')}</span>
        </label>
        <label className="flex flex-col gap-1 font-semibold text-slate-700">
          🔁 {t('asg.attempts')}
          <Select value={attempts} onChange={(e) => setAttempts(Number(e.target.value))}>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 font-semibold text-slate-700">
          🏅 {t('asg.max_score')}
          <Input
            inputMode="decimal"
            dir="ltr"
            value={maxScore}
            list="kc-scales"
            onChange={(e) => setMaxScore(e.target.value)}
          />
          <datalist id="kc-scales">
            <option value="10" />
            <option value="20" />
            <option value="100" />
          </datalist>
          <span className="text-sm font-normal text-slate-500">
            {t('asg.max_score_hint', { points: a.totalPoints })}
          </span>
        </label>
        <label className="flex flex-col gap-1 font-semibold text-slate-700 sm:col-span-2">
          👀 {t('asg.show_answers')}
          <Select
            value={showAnswers}
            onChange={(e) => setShowAnswers(e.target.value as ShowAnswers)}
          >
            {SHOW_ANSWERS.map((s) => (
              <option key={s} value={s}>
                {t('asg.show.' + s)}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <div className="flex flex-col">
        {check(lateAllowed, setLateAllowed, t('asg.late_allowed'))}
        {check(autoRelease, setAutoRelease, t('asg.auto_release'))}
        {check(shuffle, setShuffle, t('asg.shuffle'))}
      </div>
      <div>
        <Button
          loading={save.isPending && !('status' in (save.variables ?? {}))}
          disabled={!valid}
          onClick={() => save.mutate(settings)}
        >
          💾 {t('common.save')}
        </Button>
      </div>

      <div className="flex flex-col gap-3 rounded-2xl bg-slate-50 p-4">
        <h3 className="font-black">📣 {t('courses.visibility')}</h3>
        {a.status === 'draft' ? (
          <>
            <p className="text-slate-600">{t('asg.draft_hint')}</p>
            {a.questionCount === 0 && (
              <p className="font-semibold text-amber-800">{t('asg.add_questions_first')}</p>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <Button
                variant="sun"
                disabled={!a.questionCount || !valid}
                loading={save.isPending}
                onClick={() => save.mutate({ ...settings, status: 'published', publishAt: null })}
              >
                🚀 {t('courses.publish_now')}
              </Button>
              <label className="flex flex-col gap-1 text-sm font-semibold">
                {t('courses.publish_on')}
                <Input
                  type="datetime-local"
                  value={publishAt}
                  onChange={(e) => setPublishAt(e.target.value)}
                  className="w-auto"
                />
              </label>
              <Button
                variant="secondary"
                disabled={!publishAt || !a.questionCount || !valid}
                onClick={() =>
                  save.mutate({
                    ...settings,
                    status: 'published',
                    publishAt: new Date(publishAt).toISOString(),
                  })
                }
              >
                🗓️ {t('courses.schedule')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-slate-600">
              {a.live
                ? t('asg.published_hint')
                : t('courses.scheduled_hint', { date: date(a.publishAt!) })}
            </p>
            <div>
              <Button variant="ghost" onClick={() => save.mutate({ status: 'draft' })}>
                ↩️ {t('courses.unpublish')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function AttemptBadge({ s, max }: { s: AttemptSummary; max: number }) {
  const { t } = useTranslation();
  if (s.status === 'in_progress') return <Badge tone="blue">{t('asg.state.in_progress')}</Badge>;
  if (s.pending) return <Badge tone="amber">{t('asg.state.to_grade')}</Badge>;
  return (
    <Badge tone={s.published ? 'green' : 'slate'}>
      {s.score !== undefined ? fraction(s.score, max) : t('asg.state.waiting')}
      {!s.published && s.score !== undefined ? ` · ${t('asg.not_published')}` : ''}
    </Badge>
  );
}

function Submissions({ a }: { a: Teacher }) {
  const { t } = useTranslation();
  const date = useDate();
  const qc = useQueryClient();
  const subs = useQuery({
    queryKey: ['assignments', a.id, 'submissions'],
    queryFn: () => api<{ items: SubmissionRow[] }>(`/assignments/${a.id}/submissions`),
  });
  const publish = useMutation({
    mutationFn: () =>
      api<{ published: number }>(`/assignments/${a.id}/publish-results`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['assignments', a.id, 'submissions'] }),
  });
  const items = subs.data?.items ?? [];
  const ready = items.filter((r) =>
    r.attempts.some((s) => s.status === 'submitted' && !s.pending && !s.published),
  ).length;
  const submitted = items.filter((r) => r.best).length;
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-black">📥 {t('asg.submissions')}</h2>
        <span className="font-semibold text-slate-600">
          {t('asg.submitted_of', { done: submitted, total: items.length })}
        </span>
      </div>
      {subs.error && <Alert>{errorMessage(t, subs.error)}</Alert>}
      {a.access === 'owner' && ready > 0 && (
        <Alert tone="info">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{t('asg.ready_to_publish', { count: ready })}</span>
            <Button size="sm" loading={publish.isPending} onClick={() => publish.mutate()}>
              📣 {t('asg.publish_results')}
            </Button>
          </div>
        </Alert>
      )}
      {publish.isSuccess && (
        <Alert tone="success">
          {t('asg.results_published', { count: publish.data.published })}
        </Alert>
      )}
      {items.length === 0 ? (
        <p className="text-slate-600">{t('asg.no_students')}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((r) => (
            <li
              key={r.student.id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="font-bold">
                <bdi>
                  {r.student.firstName} {r.student.lastName}
                </bdi>
              </span>
              {r.attempts.length === 0 ? (
                <Badge tone="slate">{t('asg.state.not_started')}</Badge>
              ) : (
                <span className="flex flex-wrap gap-2">
                  {r.attempts.map((s) => (
                    <Link
                      key={s.id}
                      to={`/app/assignments/${a.id}/attempts/${s.id}`}
                      className="flex items-center gap-1 rounded-xl px-1 hover:bg-brand-50"
                      title={s.submittedAt ? date(s.submittedAt) : undefined}
                    >
                      <span className="text-sm text-slate-500">#{s.attempt}</span>
                      <AttemptBadge s={s} max={a.maxScore} />
                      {s.late && <Badge tone="red">{t('asg.late')}</Badge>}
                    </Link>
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function TeacherView({ a }: { a: Teacher }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const owner = a.access === 'owner';
  const changed = (next: Teacher) => {
    qc.setQueryData(['assignments', a.id, ''], { assignment: next });
    void qc.invalidateQueries({ queryKey: ['assignments', 'list'] });
  };
  const del = useMutation({
    mutationFn: () => api(`/assignments/${a.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['assignments'] });
      navigate('/app/assignments');
    },
  });
  const targets = [
    ...a.classes.map((c) => c.name),
    ...a.students.map((s) => `${s.firstName} ${s.lastName}`),
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link to="/app/assignments" className="font-semibold text-brand-700 hover:underline">
          ← {t('asg.title')}
        </Link>
        <p className="font-bold text-brand-700">
          {KIND_ICONS[a.kind]} {t('asg.kinds.' + a.kind)} · {labels.subject(a.subject)} ·{' '}
          {labels.grade(a.grade)}
        </p>
        <h1 dir="auto" className="text-3xl font-black">
          {a.title}
        </h1>
        <p className="text-slate-600">
          {t('asg.for_list', { list: targets.map(isolate).join('، ') })}
          {a.teacher && !owner
            ? ` · ${isolate(`${a.teacher.firstName} ${a.teacher.lastName}`)}`
            : ''}
        </p>
        {owner && (
          <div className="flex flex-wrap gap-2 pt-1">
            <Link
              to={`/app/assignments/${a.id}/questions`}
              className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-brand-700 px-4 font-bold text-white hover:bg-brand-900"
            >
              🧩 {a.locked ? t('asg.view_questions') : t('asg.edit_questions')}
            </Link>
            <Button variant="secondary" onClick={() => setEditing((v) => !v)}>
              ✏️ {t('courses.edit_details')}
            </Button>
          </div>
        )}
      </div>

      {editing && (
        <Card>
          <AssignmentForm
            initial={a}
            onCancel={() => setEditing(false)}
            onSaved={(n) => {
              changed(n);
              setEditing(false);
            }}
          />
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
        <div className="flex flex-col gap-6">
          {owner ? (
            <SettingsPanel key={a.updatedAt} a={a} onChanged={changed} />
          ) : (
            <Card>
              <dl>
                <Row label={t('asg.question_label')}>{a.questionCount}</Row>
                <Row label={t('asg.max_score')}>{a.maxScore}</Row>
              </dl>
            </Card>
          )}
          <Card className="flex flex-col gap-3">
            <h2 className="text-xl font-black">
              🧩 {t('asg.questions')}{' '}
              <span className="text-base text-slate-500">
                ({t('asg.total_points', { count: a.totalPoints })})
              </span>
            </h2>
            {a.questions.length === 0 ? (
              <p className="text-slate-600">{t('asg.no_questions')}</p>
            ) : (
              <ol className="flex flex-col gap-1">
                {a.questions.map((q, i) => (
                  <li
                    key={q.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2"
                  >
                    <span className="truncate">
                      {TYPE_ICONS[q.type]} <span className="font-bold">{i + 1}.</span>{' '}
                      <bdi dir="auto">{q.prompt || t('asg.type.' + q.type)}</bdi>
                    </span>
                    <span className="shrink-0 text-sm font-bold text-slate-600">
                      {t('asg.points', { count: q.points })}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
        <Submissions a={a} />
      </div>

      {owner && (
        <Card className="flex flex-wrap items-center justify-between gap-3 ring-rose-100">
          <span className="font-bold text-rose-800">{t('courses.danger')}</span>
          <ConfirmButton
            label={`🗑️ ${t('asg.delete')}`}
            question={t('asg.delete_confirm', { count: a.submissionCount })}
            loading={del.isPending}
            onConfirm={() => del.mutate()}
          />
        </Card>
      )}
    </div>
  );
}

function StudentView({ a, child }: { a: AssignmentStudentDetail; child?: string }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const date = useDate();
  const navigate = useNavigate();
  const start = useMutation({
    mutationFn: () =>
      api<{ attempt: StudentAttempt }>(`/assignments/${a.id}/attempts`, { method: 'POST' }),
    onSuccess: (r) => navigate(`/app/assignments/${a.id}/attempts/${r.attempt.id}`),
  });
  const suffix = child ? `?child=${child}` : '';
  const overdue = a.dueAt && new Date(a.dueAt) < new Date();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link
          to={child ? `/app/children/${child}` : '/app/assignments'}
          className="font-semibold text-brand-700 hover:underline"
        >
          ← {child ? t('common.back') : t('asg.my_work')}
        </Link>
        <p className="font-bold text-brand-700">
          {KIND_ICONS[a.kind]} {t('asg.kinds.' + a.kind)} · {labels.subject(a.subject)}
        </p>
        <h1 dir="auto" className="text-3xl font-black">
          {a.title}
        </h1>
        {a.teacher && (
          <p className="text-slate-600">
            🧑‍🏫 <bdi>{`${a.teacher.firstName} ${a.teacher.lastName}`}</bdi>
          </p>
        )}
      </div>
      {a.instructions && (
        <Card>
          <p dir="auto" className="whitespace-pre-wrap text-lg">
            {a.instructions}
          </p>
        </Card>
      )}
      <Card>
        <dl>
          <Row label={t('asg.question_label')}>{a.questionCount}</Row>
          <Row label={t('asg.time_limit')}>
            {a.timeLimit ? t('asg.minutes', { count: a.timeLimit }) : t('asg.no_limit')}
          </Row>
          {a.dueAt && (
            <Row label={t('asg.due_label')}>
              <span className={overdue ? 'text-rose-700' : undefined}>{date(a.dueAt)}</span>
            </Row>
          )}
          <Row label={t('asg.attempts')}>
            {t('asg.attempts_used', { used: a.attemptsList.length, total: a.attempts })}
          </Row>
          <Row label={t('asg.max_score')}>{a.maxScore}</Row>
          {a.score !== undefined && (
            <Row label={t('asg.best_score')}>{fraction(a.score, a.maxScore)}</Row>
          )}
        </dl>
      </Card>
      {start.error && <Alert>{errorMessage(t, start.error)}</Alert>}
      {a.access === 'student' && (a.inProgress || a.canStart) && (
        <div>
          {a.inProgress ? (
            <Button
              size="lg"
              variant="sun"
              onClick={() => navigate(`/app/assignments/${a.id}/attempts/${a.inProgress}`)}
            >
              ▶️ {t('asg.continue')}
            </Button>
          ) : (
            <Button
              size="lg"
              variant="sun"
              loading={start.isPending}
              onClick={() => start.mutate()}
            >
              🚀 {a.attemptsList.length ? t('asg.try_again') : t('asg.start')}
            </Button>
          )}
          {a.timeLimit && !a.inProgress && (
            <p className="mt-2 text-sm text-slate-600">
              {t('asg.timer_warning', { count: a.timeLimit })}
            </p>
          )}
        </div>
      )}
      {a.attemptsList.length > 0 && (
        <Card className="flex flex-col gap-3">
          <h2 className="text-xl font-black">{t('asg.my_attempts')}</h2>
          <ul className="flex flex-col gap-2">
            {a.attemptsList
              .filter((s) => !child || s.status === 'submitted')
              .map((s) => (
                <li key={s.id}>
                  <Link
                    to={`/app/assignments/${a.id}/attempts/${s.id}${suffix}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-slate-50 p-3 hover:bg-brand-50"
                  >
                    <span className="font-bold">
                      {t('asg.attempt_n', { n: s.attempt })}
                      {s.submittedAt && (
                        <span className="ms-2 text-sm font-normal text-slate-600">
                          {date(s.submittedAt)}
                        </span>
                      )}
                    </span>
                    {s.status === 'in_progress' ? (
                      <Badge tone="blue">{t('asg.state.in_progress')}</Badge>
                    ) : s.published && s.score !== undefined ? (
                      <Badge tone="green">{fraction(s.score, a.maxScore)}</Badge>
                    ) : (
                      <Badge tone="amber">{t('asg.state.waiting')}</Badge>
                    )}
                  </Link>
                </li>
              ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function isTeacherView(a: Detail): a is AssignmentTeacherDetail {
  return a.access === 'owner' || a.access === 'school';
}

export default function AssignmentDetail() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const child = params.get('child') ?? undefined;
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['assignments', id, child ?? ''],
    queryFn: () => api<{ assignment: Detail }>(`/assignments/${id}`, { query: { child } }),
  });
  if (q.isPending) return <PageLoader />;
  if (q.error || !q.data) return <Alert>{errorMessage(t, q.error)}</Alert>;
  const a = q.data.assignment;
  return isTeacherView(a) ? <TeacherView a={a} /> : <StudentView a={a} child={child} />;
}
