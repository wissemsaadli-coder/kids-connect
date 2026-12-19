import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { MANUAL_TYPES, studentQuestion, totalScore, type Answer } from '@kc/shared';
import { ApiError, api } from '../../api/client';
import type {
  AssignmentDetail,
  AssignmentMediaInfo,
  PlayerQuestion,
  StudentAttempt,
  TeacherAttempt,
} from '../../api/types';
import { Alert, Badge, Button, Card, Input, PageLoader } from '../../components/ui';
import { fraction } from '../../lib/bidi';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { useDate } from './Assignments';
import { AnswerInput, QuestionPrompt, Solution, parseNumber } from './questions';
import { MediaView, Recorder } from './widgets';

type Answers = Record<string, Answer>;

function answered(a?: Answer) {
  if (!a) return false;
  switch (a.type) {
    case 'single':
      return !!a.choice;
    case 'multiple':
      return a.choices.length > 0;
    case 'short':
    case 'long':
    case 'image':
    case 'dictation':
      return a.text.trim() !== '';
    case 'blanks':
      return a.values.some((v) => v.trim() !== '');
    case 'matching':
      return Object.keys(a.pairs).length > 0;
    case 'classification':
      return Object.keys(a.groups).length > 0;
    case 'label':
      return Object.keys(a.labels).length > 0;
    default:
      return true;
  }
}

function Countdown({ endsAt, onEnd }: { endsAt: string; onEnd: () => void }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(Date.now());
  const fired = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.floor((new Date(endsAt).getTime() - now) / 1000));
  useEffect(() => {
    if (left === 0 && !fired.current) {
      fired.current = true;
      onEnd();
    }
  }, [left, onEnd]);
  const low = left < 60;
  return (
    <span
      role="timer"
      aria-label={t('asg.time_left')}
      className={cn(
        'rounded-full px-3 py-1 font-black tabular-nums',
        low ? 'bg-rose-100 text-rose-800' : 'bg-sun-100 text-slate-900',
      )}
    >
      ⏱️ {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
    </span>
  );
}

/** The student answers the questions; answers are saved as they go. */
function Player({
  assignmentId,
  title,
  attempt,
  onDone,
  onStale,
}: {
  assignmentId: string;
  title: string;
  attempt: StudentAttempt;
  onDone: (a: StudentAttempt) => void;
  /** The attempt was closed elsewhere (time up, another tab): reload it. */
  onStale: () => void;
}) {
  const { t } = useTranslation();
  // An ordering left as shown is still an answer: start from the order the student sees.
  const [answers, setAnswers] = useState<Answers>(() => {
    const start: Answers = { ...attempt.answers };
    for (const q of attempt.questions)
      if (q.type === 'ordering' && !start[q.id])
        start[q.id] = { type: 'ordering', order: q.items.map((i) => i.id) };
    return start;
  });
  const [media, setMedia] = useState<Record<string, AssignmentMediaInfo>>(attempt.media);
  const [state, setState] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved');
  const [confirming, setConfirming] = useState(false);
  const latest = useRef(answers);
  latest.current = answers;
  const base = `/assignments/${assignmentId}/attempts/${attempt.id}`;

  const saveNow = useCallback(async () => {
    setState('saving');
    try {
      await api(`${base}/answers`, { method: 'PUT', body: { answers: latest.current } });
      setState('saved');
    } catch (err) {
      setState('error');
      if (err instanceof ApiError && err.status === 409) onStale();
    }
  }, [base, onStale]);

  // Save a moment after the student stops typing.
  useEffect(() => {
    if (state !== 'dirty') return;
    const timer = setTimeout(() => void saveNow(), 1500);
    return () => clearTimeout(timer);
  }, [answers, state, saveNow]);

  const submit = useMutation({
    mutationFn: () =>
      api<{ attempt: StudentAttempt }>(`${base}/submit`, {
        method: 'POST',
        body: { answers: latest.current },
      }),
    onSuccess: (r) => onDone(r.attempt),
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) onStale();
    },
  });
  const timeUp = useCallback(() => submit.mutate(), [submit]);

  const set = (qid: string, a: Answer | undefined) => {
    setAnswers((prev) => {
      const next = { ...prev };
      if (a) next[qid] = a;
      else delete next[qid];
      return next;
    });
    setState('dirty');
  };
  const upload = async (file: Blob, name: string) => {
    const form = new FormData();
    form.append('file', file, name);
    const { media: m } = await api<{ media: AssignmentMediaInfo }>(`${base}/media`, {
      method: 'POST',
      body: form,
    });
    setMedia((prev) => ({ ...prev, [m.id]: m }));
    return m;
  };

  const done = attempt.questions.filter((q) => answered(answers[q.id])).length;
  const total = attempt.questions.length;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-28">
      <div className="flex flex-col gap-1">
        <Link
          to={`/app/assignments/${assignmentId}`}
          className="font-semibold text-brand-700 hover:underline"
        >
          ← <bdi>{title}</bdi>
        </Link>
        <h1 className="text-2xl font-black">{t('asg.attempt_n', { n: attempt.attempt })}</h1>
      </div>
      {attempt.questions.map((q, i) => (
        <Card key={q.id} className="flex flex-col gap-4">
          <QuestionPrompt index={i} q={q} media={media} />
          <AnswerInput
            q={q}
            value={answers[q.id]}
            onChange={(a) => set(q.id, a)}
            media={media}
            upload={upload}
          />
        </Card>
      ))}
      {submit.error && <Alert>{errorMessage(t, submit.error)}</Alert>}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 p-3 backdrop-blur">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {attempt.endsAt && <Countdown endsAt={attempt.endsAt} onEnd={timeUp} />}
            <span className="font-semibold text-slate-700">
              {t('asg.answered', { done, total })}
            </span>
            <span role="status" className="text-sm text-slate-500">
              {state === 'saving'
                ? t('asg.saving')
                : state === 'error'
                  ? `⚠️ ${t('asg.save_failed')}`
                  : state === 'saved'
                    ? `✓ ${t('asg.saved')}`
                    : ''}
            </span>
          </div>
          {confirming ? (
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">
                {done < total
                  ? t('asg.confirm_unanswered', { count: total - done })
                  : t('asg.confirm_submit')}
              </span>
              <Button variant="sun" loading={submit.isPending} onClick={() => submit.mutate()}>
                {t('common.yes')}
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                {t('common.no')}
              </Button>
            </span>
          ) : (
            <Button size="lg" variant="sun" onClick={() => setConfirming(true)}>
              📨 {t('asg.submit')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** A submitted attempt, as the student or a parent sees it. */
function Result({
  assignmentId,
  title,
  attempt,
  child,
}: {
  assignmentId: string;
  title: string;
  attempt: StudentAttempt;
  child?: string;
}) {
  const { t } = useTranslation();
  const date = useDate();
  const r = attempt.result;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <Link
          to={`/app/assignments/${assignmentId}${child ? `?child=${child}` : ''}`}
          className="font-semibold text-brand-700 hover:underline"
        >
          ← <bdi>{title}</bdi>
        </Link>
        <h1 className="text-2xl font-black">{t('asg.attempt_n', { n: attempt.attempt })}</h1>
        {attempt.submittedAt && (
          <p className="text-slate-600">
            {t('asg.submitted_on', { date: date(attempt.submittedAt) })}
            {attempt.autoSubmitted ? ` · ${t('asg.auto_submitted')}` : ''}
            {attempt.late ? ` · ${t('asg.late')}` : ''}
          </p>
        )}
      </div>
      {r ? (
        <Card className="flex flex-col items-center gap-2 bg-gradient-to-br from-sun-100 to-white text-center">
          <p className="text-5xl" aria-hidden>
            {r.score / r.maxScore >= 0.8 ? '🌟' : r.score / r.maxScore >= 0.5 ? '👍' : '💪'}
          </p>
          <p className="text-4xl font-black tabular-nums">{fraction(r.score, r.maxScore)}</p>
          <p className="text-slate-600">
            {t('asg.points_of', { points: r.points, max: r.maxPoints })}
          </p>
          {r.feedbackAudio && (
            <div className="mt-2 w-full text-start">
              <p className="mb-1 font-semibold">🎙️ {t('gb.voice_comment')}</p>
              <MediaView media={r.feedbackAudio} />
            </div>
          )}
          {r.feedback && (
            <blockquote
              dir="auto"
              className="mt-2 w-full whitespace-pre-wrap rounded-2xl bg-white p-4 text-start ring-1 ring-slate-200"
            >
              💬 {r.feedback}
            </blockquote>
          )}
        </Card>
      ) : (
        <Alert tone="info">⏳ {t('asg.waiting_result')}</Alert>
      )}
      {!attempt.answersShown && <p className="text-sm text-slate-600">{t('asg.answers_hidden')}</p>}
      {attempt.questions.map((q, i) => (
        <Card key={q.id} className="flex flex-col gap-4">
          <QuestionPrompt
            index={i}
            q={q}
            media={attempt.media}
            extra={
              typeof q.score === 'number'
                ? t('asg.points_of', { points: q.score, max: q.points })
                : undefined
            }
          />
          <AnswerInput
            q={q}
            value={attempt.answers[q.id]}
            onChange={() => {}}
            media={attempt.media}
            disabled
          />
          {q.solution && <Solution q={q.solution} media={attempt.media} />}
        </Card>
      ))}
    </div>
  );
}

/** The teacher checks the answers, gives points where needed and publishes the result. */
function Grading({
  assignmentId,
  title,
  attempt,
  canGrade,
}: {
  assignmentId: string;
  title: string;
  attempt: TeacherAttempt;
  canGrade: boolean;
}) {
  const { t } = useTranslation();
  const date = useDate();
  const qc = useQueryClient();
  const [raw, setRaw] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      attempt.questions.map((q) => {
        const m = attempt.scores[q.id]?.manual;
        return [q.id, typeof m === 'number' ? String(m) : ''];
      }),
    ),
  );
  const [feedback, setFeedback] = useState(attempt.feedback ?? '');
  const manual = Object.fromEntries(
    attempt.questions.map((q) => [
      q.id,
      raw[q.id]?.trim() ? (parseNumber(raw[q.id]!) ?? NaN) : null,
    ]),
  );
  const invalid = attempt.questions.some((q) => {
    const v = manual[q.id];
    return typeof v === 'number' && (Number.isNaN(v) || v < 0 || v > q.points);
  });
  const preview = totalScore(
    Object.fromEntries(
      attempt.questions.map((q) => [
        q.id,
        { ...attempt.scores[q.id]!, max: q.points, manual: manual[q.id] },
      ]),
    ),
    attempt.maxScore,
  );
  const grade = useMutation({
    mutationFn: (publish: boolean) =>
      api<{ attempt: TeacherAttempt }>(
        `/assignments/${assignmentId}/attempts/${attempt.id}/grade`,
        {
          method: 'PATCH',
          body: { scores: manual, feedback, publish },
        },
      ),
    onSuccess: (r) => {
      qc.setQueryData(['assignments', assignmentId, 'attempt', attempt.id, ''], {
        attempt: r.attempt,
      });
      void qc.invalidateQueries({ queryKey: ['assignments', assignmentId, 'submissions'] });
      void qc.invalidateQueries({ queryKey: ['assignments', 'list'] });
    },
  });
  const name = attempt.student ? `${attempt.student.firstName} ${attempt.student.lastName}` : '';
  const submitted = attempt.status === 'submitted';

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-28">
      <div className="flex flex-col gap-1">
        <Link
          to={`/app/assignments/${assignmentId}`}
          className="font-semibold text-brand-700 hover:underline"
        >
          ← <bdi>{title}</bdi>
        </Link>
        <h1 className="text-2xl font-black">
          <bdi>{name}</bdi> · {t('asg.attempt_n', { n: attempt.attempt })}
        </h1>
        <p className="flex flex-wrap items-center gap-2 text-slate-600">
          {submitted ? (
            t('asg.submitted_on', { date: date(attempt.submittedAt!) })
          ) : (
            <Badge tone="blue">{t('asg.state.in_progress')}</Badge>
          )}
          {attempt.autoSubmitted && <Badge tone="amber">{t('asg.auto_submitted')}</Badge>}
          {attempt.late && <Badge tone="red">{t('asg.late')}</Badge>}
          {attempt.publishedAt ? (
            <Badge tone="green">{t('asg.published_result')}</Badge>
          ) : (
            submitted && <Badge tone="slate">{t('asg.not_published')}</Badge>
          )}
        </p>
      </div>
      {attempt.questions.map((q, i) => {
        const view: PlayerQuestion = { ...studentQuestion(q, attempt.id), media: q.media };
        const s = attempt.scores[q.id];
        const needsTeacher = MANUAL_TYPES.includes(q.type);
        return (
          <Card
            key={q.id}
            className={cn(
              'flex flex-col gap-4',
              needsTeacher && typeof s?.manual !== 'number' && submitted && 'ring-2 ring-amber-300',
            )}
          >
            <QuestionPrompt index={i} q={q} media={attempt.media} />
            <AnswerInput
              q={view}
              value={attempt.answers[q.id]}
              onChange={() => {}}
              media={attempt.media}
              disabled
            />
            <Solution q={q} media={attempt.media} />
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-slate-50 p-3">
              <span className="font-semibold">
                {typeof s?.auto === 'number'
                  ? t('asg.auto_score', { points: s.auto, max: q.points })
                  : t('asg.teacher_graded')}
              </span>
              {canGrade && submitted && (
                <label className="flex items-center gap-2 font-semibold">
                  {needsTeacher ? t('asg.points_label') : t('asg.override')}
                  <Input
                    inputMode="decimal"
                    dir="ltr"
                    value={raw[q.id] ?? ''}
                    placeholder={typeof s?.auto === 'number' ? String(s.auto) : '—'}
                    aria-invalid={Number.isNaN(manual[q.id]) || (manual[q.id] ?? 0) > q.points}
                    onChange={(e) => setRaw((p) => ({ ...p, [q.id]: e.target.value }))}
                    className="w-24"
                  />
                  <span className="text-slate-500">/ {q.points}</span>
                </label>
              )}
            </div>
          </Card>
        );
      })}
      {canGrade && submitted && (
        <Card className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 font-semibold text-slate-700">
            💬 {t('asg.feedback')}
            <textarea
              dir="auto"
              rows={3}
              maxLength={3000}
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              className="w-full rounded-2xl border-2 border-slate-200 p-3 outline-none focus:border-brand-500"
            />
          </label>
          <div className="flex flex-col gap-2">
            <p className="font-semibold text-slate-700">🎙️ {t('gb.voice_comment')}</p>
            <Recorder
              current={attempt.feedbackAudio}
              upload={async (file, name) => {
                const form = new FormData();
                form.append('file', file, name);
                const r = await api<{ attempt: TeacherAttempt }>(
                  `/assignments/${assignmentId}/attempts/${attempt.id}/feedback-audio`,
                  { method: 'POST', body: form },
                );
                return r.attempt.feedbackAudio!;
              }}
              onSaved={() =>
                void qc.invalidateQueries({
                  queryKey: ['assignments', assignmentId, 'attempt', attempt.id],
                })
              }
            />
            {attempt.feedbackAudio && (
              <Button
                size="sm"
                variant="ghost"
                className="w-fit"
                onClick={async () => {
                  await api(`/assignments/${assignmentId}/attempts/${attempt.id}/feedback-audio`, {
                    method: 'DELETE',
                  });
                  void qc.invalidateQueries({
                    queryKey: ['assignments', assignmentId, 'attempt', attempt.id],
                  });
                }}
              >
                🗑️ {t('gb.remove_voice')}
              </Button>
            )}
          </div>
        </Card>
      )}
      {grade.error && <Alert>{errorMessage(t, grade.error)}</Alert>}
      {submitted && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 p-3 backdrop-blur">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
            <p className="font-black tabular-nums">
              {fraction(preview.score, attempt.maxScore)}
              <span className="ms-2 text-sm font-semibold text-slate-600">
                {t('asg.points_of', { points: preview.points, max: preview.maxPoints })}
                {preview.pending > 0 && ` · ${t('asg.left_to_grade', { count: preview.pending })}`}
              </span>
            </p>
            {canGrade && (
              <span className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  loading={grade.isPending && grade.variables === false}
                  disabled={invalid}
                  onClick={() => grade.mutate(false)}
                >
                  💾 {t('common.save')}
                </Button>
                <Button
                  variant="sun"
                  loading={grade.isPending && grade.variables === true}
                  disabled={invalid || preview.pending > 0}
                  onClick={() => grade.mutate(true)}
                >
                  📣 {attempt.publishedAt ? t('asg.save_published') : t('asg.save_publish')}
                </Button>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function Attempt() {
  const { id = '', sid = '' } = useParams();
  const [params] = useSearchParams();
  const child = params.get('child') ?? undefined;
  const { t } = useTranslation();
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['assignments', id, child ?? ''],
    queryFn: () =>
      api<{ assignment: AssignmentDetail }>(`/assignments/${id}`, { query: { child } }),
  });
  const q = useQuery({
    queryKey: ['assignments', id, 'attempt', sid, child ?? ''],
    queryFn: () =>
      api<{ attempt: StudentAttempt | TeacherAttempt }>(`/assignments/${id}/attempts/${sid}`, {
        query: { child },
      }),
    // An open attempt must not be refetched under the student's typing.
    refetchOnWindowFocus: false,
  });
  if (q.isPending || detail.isPending) return <PageLoader />;
  if (q.error || !q.data) return <Alert>{errorMessage(t, q.error)}</Alert>;
  const a = detail.data?.assignment;
  const title = a?.title ?? '';
  const attempt = q.data.attempt;
  if ('scores' in attempt)
    return (
      <Grading
        key={attempt.id}
        assignmentId={id}
        title={title}
        attempt={attempt}
        canGrade={a?.access === 'owner'}
      />
    );
  if (attempt.status === 'in_progress' && a?.access === 'student')
    return (
      <Player
        assignmentId={id}
        title={title}
        attempt={attempt}
        onDone={(done) => {
          qc.setQueryData(['assignments', id, 'attempt', sid, ''], { attempt: done });
          void qc.invalidateQueries({ queryKey: ['assignments', id, ''] });
          void qc.invalidateQueries({ queryKey: ['assignments', 'list'] });
          window.scrollTo({ top: 0 });
        }}
        onStale={() => void qc.invalidateQueries({ queryKey: ['assignments', id, 'attempt', sid] })}
      />
    );
  return <Result assignmentId={id} title={title} attempt={attempt} child={child} />;
}
