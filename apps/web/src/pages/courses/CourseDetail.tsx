import { AssignmentCard } from '../assignments/Assignments';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, mediaSrc } from '../../api/client';
import { PictureUpload } from '../../components/PictureUpload';
import type { CourseDetail as Course } from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { Alert, Badge, Button, Card, Input, PageLoader } from '../../components/ui';
import { isolate } from '../../lib/bidi';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { CourseForm } from './CourseForm';
import { ProgressBar, StatusBadge } from './parts';

type Outline = { id: string; lessons: string[] }[];

function outlineOf(c: Course): Outline {
  return c.chapters.map((ch) => ({ id: ch.id, lessons: ch.lessons.map((l) => l.id) }));
}

function move<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** Asks once more before a destructive action, without a browser dialog. */
export function ConfirmButton({
  label,
  question,
  onConfirm,
  loading,
}: {
  label: string;
  question: string;
  onConfirm: () => void;
  loading?: boolean;
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <Button variant="ghost" size="sm" onClick={() => setAsking(true)}>
        {label}
      </Button>
    );
  return (
    <span className="flex flex-wrap items-center gap-2 rounded-2xl bg-rose-50 p-2 text-sm">
      <span className="font-semibold text-rose-800">{question}</span>
      <Button variant="danger" size="sm" loading={loading} onClick={onConfirm}>
        {t('common.yes')}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
        {t('common.no')}
      </Button>
    </span>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-10 place-items-center rounded-xl bg-slate-100 text-lg font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-30"
    >
      {children}
    </button>
  );
}

/** Local time for a datetime-local input. */
export function toLocalInput(iso?: string) {
  const d = iso ? new Date(iso) : new Date(Date.now() + 24 * 3_600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function PublishPanel({ c, onChanged }: { c: Course; onChanged: (c: Course) => void }) {
  const { t } = useTranslation();
  const [when, setWhen] = useState(() => toLocalInput(c.publishAt));
  const [scheduling, setScheduling] = useState(false);
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<{ course: Course }>(`/courses/${c.id}`, { method: 'PATCH', body }),
    onSuccess: (r) => {
      setScheduling(false);
      onChanged(r.course);
    },
  });
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-black">{t('courses.visibility')}</h2>
        <StatusBadge c={c} />
      </div>
      <p className="text-slate-600">
        {c.status === 'draft'
          ? t('courses.draft_hint')
          : c.live
            ? t('courses.published_hint')
            : t('courses.scheduled_hint')}
      </p>
      {save.error && <Alert>{errorMessage(t, save.error)}</Alert>}
      <div className="flex flex-wrap items-center gap-2">
        {(c.status === 'draft' || !c.live) && (
          <Button
            variant="sun"
            loading={save.isPending && !scheduling}
            disabled={!c.lessonCount}
            onClick={() => save.mutate({ status: 'published', publishAt: null })}
          >
            🚀 {t('courses.publish_now')}
          </Button>
        )}
        {!scheduling && (
          <Button variant="ghost" onClick={() => setScheduling(true)} disabled={!c.lessonCount}>
            🗓️ {c.publishAt && !c.live ? t('courses.change_date') : t('courses.schedule')}
          </Button>
        )}
        {c.status === 'published' && (
          <Button
            variant="ghost"
            loading={save.isPending}
            onClick={() => save.mutate({ status: 'draft', publishAt: null })}
          >
            {t('courses.unpublish')}
          </Button>
        )}
      </div>
      {!c.lessonCount && <p className="text-sm text-slate-500">{t('courses.add_lesson_first')}</p>}
      {scheduling && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate({ status: 'published', publishAt: new Date(when).toISOString() });
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="font-semibold">{t('courses.publish_on')}</span>
            <Input
              type="datetime-local"
              value={when}
              min={toLocalInput(new Date().toISOString())}
              onChange={(e) => setWhen(e.target.value)}
              className="w-auto"
            />
          </label>
          <Button type="submit" loading={save.isPending} disabled={!when}>
            {t('courses.schedule')}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setScheduling(false)}>
            {t('common.cancel')}
          </Button>
        </form>
      )}
    </Card>
  );
}

function OutlineEditor({ c, onChanged }: { c: Course; onChanged: (c: Course) => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [chapterTitle, setChapterTitle] = useState('');
  const [lessonTitles, setLessonTitles] = useState<Record<string, string>>({});
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, fn: () => Promise<Course | void>) {
    setError(null);
    setBusy(key);
    try {
      const next = await fn();
      if (next) onChanged(next);
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(null);
    }
  }
  const course = (r: { course: Course }) => r.course;
  const reorder = (outline: Outline) =>
    run('outline', () =>
      api<{ course: Course }>(`/courses/${c.id}/outline`, {
        method: 'PUT',
        body: { chapters: outline },
      }).then(course),
    );
  const outline = outlineOf(c);

  function moveLesson(ci: number, li: number, dir: -1 | 1) {
    const next = outline.map((ch) => ({ ...ch, lessons: [...ch.lessons] }));
    const lessons = next[ci]!.lessons;
    const target = li + dir;
    if (target >= 0 && target < lessons.length) {
      next[ci]!.lessons = move(lessons, li, target);
    } else {
      // Past the edge: into the end of the previous chapter or the start of the next one.
      const other = next[ci + dir];
      if (!other) return;
      const [id] = lessons.splice(li, 1);
      if (dir < 0) other.lessons.push(id!);
      else other.lessons.unshift(id!);
    }
    void reorder(next);
  }

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-2xl font-black">{t('courses.outline')}</h2>
      {error && <Alert>{error}</Alert>}
      {c.chapters.length === 0 && (
        <Card className="text-slate-600">{t('courses.no_chapters')}</Card>
      )}
      <ol className="flex flex-col gap-4">
        {c.chapters.map((ch, ci) => (
          <li key={ch.id}>
            <Card className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="grid size-9 place-items-center rounded-full bg-brand-100 font-black text-brand-900">
                  {ci + 1}
                </span>
                {renaming?.id === ch.id ? (
                  <form
                    className="flex flex-1 flex-wrap gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(`rename-${ch.id}`, () =>
                        api<{ course: Course }>(`/courses/${c.id}/chapters/${ch.id}`, {
                          method: 'PATCH',
                          body: { title: renaming.title },
                        }).then((r) => {
                          setRenaming(null);
                          return r.course;
                        }),
                      );
                    }}
                  >
                    <Input
                      aria-label={t('courses.chapter_title')}
                      value={renaming.title}
                      maxLength={120}
                      onChange={(e) => setRenaming({ id: ch.id, title: e.target.value })}
                      className="flex-1"
                      autoFocus
                    />
                    <Button type="submit" size="sm" loading={busy === `rename-${ch.id}`}>
                      {t('admin.save')}
                    </Button>
                  </form>
                ) : (
                  <h3 dir="auto" className="flex-1 text-xl font-black">
                    {ch.title}
                  </h3>
                )}
                <div className="flex gap-1.5">
                  <IconButton
                    label={t('courses.move_up')}
                    disabled={ci === 0 || busy !== null}
                    onClick={() => void reorder(move(outline, ci, ci - 1))}
                  >
                    ↑
                  </IconButton>
                  <IconButton
                    label={t('courses.move_down')}
                    disabled={ci === c.chapters.length - 1 || busy !== null}
                    onClick={() => void reorder(move(outline, ci, ci + 1))}
                  >
                    ↓
                  </IconButton>
                  <IconButton
                    label={t('courses.rename')}
                    onClick={() => setRenaming({ id: ch.id, title: ch.title })}
                  >
                    ✏️
                  </IconButton>
                </div>
              </div>

              <ul className="flex flex-col gap-2">
                {ch.lessons.map((l, li) => (
                  <li
                    key={l.id}
                    className="flex flex-wrap items-center gap-2 rounded-2xl bg-slate-50 p-2 ps-3"
                  >
                    <Link
                      to={`/app/courses/${c.id}/lessons/${l.id}/edit`}
                      className="flex-1 font-bold text-brand-700 hover:underline"
                    >
                      📝 <bdi>{l.title}</bdi>
                    </Link>
                    <span className="text-sm text-slate-500">
                      {t('courses.block_count', { count: l.blockCount })}
                    </span>
                    <IconButton
                      label={t('courses.move_up')}
                      disabled={(ci === 0 && li === 0) || busy !== null}
                      onClick={() => moveLesson(ci, li, -1)}
                    >
                      ↑
                    </IconButton>
                    <IconButton
                      label={t('courses.move_down')}
                      disabled={
                        (ci === c.chapters.length - 1 && li === ch.lessons.length - 1) ||
                        busy !== null
                      }
                      onClick={() => moveLesson(ci, li, 1)}
                    >
                      ↓
                    </IconButton>
                  </li>
                ))}
              </ul>

              <form
                className="flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const title = (lessonTitles[ch.id] ?? '').trim();
                  if (!title) return;
                  void run(`lesson-${ch.id}`, async () => {
                    const r = await api<{ lesson: { id: string } }>(`/courses/${c.id}/lessons`, {
                      method: 'POST',
                      body: { chapterId: ch.id, title },
                    });
                    setLessonTitles((s) => ({ ...s, [ch.id]: '' }));
                    navigate(`/app/courses/${c.id}/lessons/${r.lesson.id}/edit`);
                  });
                }}
              >
                <Input
                  aria-label={t('courses.new_lesson_title')}
                  placeholder={t('courses.new_lesson_title')}
                  value={lessonTitles[ch.id] ?? ''}
                  maxLength={120}
                  onChange={(e) => setLessonTitles((s) => ({ ...s, [ch.id]: e.target.value }))}
                  className="min-w-0 flex-1"
                />
                <Button
                  type="submit"
                  disabled={!(lessonTitles[ch.id] ?? '').trim()}
                  loading={busy === `lesson-${ch.id}`}
                >
                  ➕ {t('courses.add_lesson')}
                </Button>
              </form>
              <div className="self-end">
                <ConfirmButton
                  label={t('courses.delete_chapter')}
                  question={t('courses.delete_chapter_confirm', { count: ch.lessons.length })}
                  loading={busy === `delete-${ch.id}`}
                  onConfirm={() =>
                    void run(`delete-${ch.id}`, () =>
                      api<{ course: Course }>(`/courses/${c.id}/chapters/${ch.id}`, {
                        method: 'DELETE',
                      }).then(course),
                    )
                  }
                />
              </div>
            </Card>
          </li>
        ))}
      </ol>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run('chapter', () =>
            api<{ course: Course }>(`/courses/${c.id}/chapters`, {
              method: 'POST',
              body: { title: chapterTitle.trim() },
            }).then((r) => {
              setChapterTitle('');
              return r.course;
            }),
          );
        }}
      >
        <Input
          aria-label={t('courses.new_chapter_title')}
          placeholder={t('courses.new_chapter_title')}
          value={chapterTitle}
          maxLength={120}
          onChange={(e) => setChapterTitle(e.target.value)}
          className="min-w-0 flex-1"
        />
        <Button type="submit" disabled={!chapterTitle.trim()} loading={busy === 'chapter'}>
          ➕ {t('courses.add_chapter')}
        </Button>
      </form>
    </section>
  );
}

/** What students and parents see: chapters, lessons and progress. */
function ReaderOutline({ c, child }: { c: Course; child?: string }) {
  const { t } = useTranslation();
  const firstTodo = c.chapters.flatMap((ch) => ch.lessons).find((l) => l.done === false);
  return (
    <section className="flex flex-col gap-4">
      {c.progress && (
        <Card className="flex flex-col gap-3">
          <p className="font-bold">
            {t('courses.progress_text', { done: c.progress.done, total: c.progress.total })}
          </p>
          <ProgressBar progress={c.progress} big />
          {c.access === 'student' && firstTodo && (
            <Link
              to={`/app/courses/${c.id}/lessons/${firstTodo.id}`}
              className="inline-flex min-h-12 items-center justify-center self-start rounded-2xl bg-brand-700 px-6 text-lg font-black text-white hover:bg-brand-900"
            >
              ▶️ {c.progress.done ? t('courses.continue') : t('courses.start')}
            </Link>
          )}
          {c.progress.total > 0 && c.progress.done === c.progress.total && (
            <p className="text-lg font-black text-emerald-700">🎉 {t('courses.all_done')}</p>
          )}
        </Card>
      )}
      <ol className="flex flex-col gap-4">
        {c.chapters.map((ch, ci) => (
          <li key={ch.id}>
            <Card className="flex flex-col gap-3">
              <h2 className="flex items-center gap-2 text-xl font-black">
                <span className="grid size-9 place-items-center rounded-full bg-brand-100 text-brand-900">
                  {ci + 1}
                </span>
                <bdi>{ch.title}</bdi>
              </h2>
              <ul className="flex flex-col gap-2">
                {ch.lessons.map((l) => (
                  <li key={l.id}>
                    <Link
                      to={`/app/courses/${c.id}/lessons/${l.id}${child ? `?child=${child}` : ''}`}
                      className={cn(
                        'flex min-h-14 items-center gap-3 rounded-2xl p-3 font-bold ring-2 transition',
                        l.done
                          ? 'bg-emerald-50 ring-emerald-200'
                          : 'bg-white ring-slate-100 hover:ring-brand-500',
                      )}
                    >
                      <span className="text-2xl" aria-hidden>
                        {l.done ? '✅' : '📖'}
                      </span>
                      <span dir="auto" className="flex-1">
                        {l.title}
                      </span>
                      {l.done && <span className="sr-only">{t('courses.done')}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Exercises and homework linked to the course; they count in its progress. */
function CourseAssignments({ c, owner, child }: { c: Course; owner?: boolean; child?: string }) {
  const { t } = useTranslation();
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-black">🧩 {t('asg.title')}</h2>
        {owner && (
          <Link
            to={`/app/assignments?new&course=${c.id}`}
            className="inline-flex min-h-11 items-center rounded-2xl px-4 font-bold text-brand-700 ring-2 ring-brand-100 hover:bg-brand-100"
          >
            ➕ {t('asg.new')}
          </Link>
        )}
      </div>
      {c.assignments.length === 0 ? (
        <p className="text-slate-600">{t('gb.course_no_assignments')}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {c.assignments.map((a) => (
            <li key={a.id}>
              <AssignmentCard
                a={a}
                to={`/app/assignments/${a.id}${child ? `?child=${child}` : ''}`}
              />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function CourseDetail() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const child = params.get('child') ?? undefined;
  const { t } = useTranslation();
  const labels = useLabels();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const key = ['courses', 'detail', id, child];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<{ course: Course }>(`/courses/${id}`, { query: { child } }),
  });
  const del = useMutation({
    mutationFn: () => api(`/courses/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['courses'] });
      navigate('/app/courses');
    },
  });
  const setCourse = (c: Course) => {
    qc.setQueryData(key, { course: c });
    void qc.invalidateQueries({ queryKey: ['courses', 'list'] });
  };

  if (q.isPending) return <PageLoader />;
  if (q.error || !q.data) return <Alert>{errorMessage(t, q.error)}</Alert>;
  const c = q.data.course;
  const isOwner = c.access === 'owner';
  const back = c.access === 'parent' && child ? `/app/children/${child}` : '/app/courses';

  return (
    <div className="flex flex-col gap-6">
      {c.coverUrl && (
        <img
          src={mediaSrc(c.coverUrl)}
          alt=""
          className="aspect-[3/1] max-h-56 w-full rounded-3xl object-cover"
        />
      )}
      <div className="flex flex-col gap-2">
        <Link to={back} className="font-bold text-brand-700 hover:underline">
          ← {c.access === 'parent' ? t('nav.children') : t('courses.title')}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 dir="auto" className="text-3xl font-black">
            {c.title}
          </h1>
          {isOwner && <StatusBadge c={c} />}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-slate-600">
          <Badge tone="blue">{labels.subject(c.subject)}</Badge>
          <span className="font-bold text-brand-700">{labels.grade(c.grade)}</span>
          {c.teacher && !isOwner && (
            <span>
              ·{' '}
              {t('classes.teacher_name', {
                name: isolate(`${c.teacher.firstName} ${c.teacher.lastName}`),
              })}
            </span>
          )}
          {isOwner && c.classes.length > 0 && (
            <span>· {c.classes.map((k) => k.name).join(', ')}</span>
          )}
        </div>
        {c.description && (
          <p dir="auto" className="max-w-3xl text-slate-700">
            {c.description}
          </p>
        )}
      </div>

      {isOwner ? (
        <>
          {editing ? (
            <Card>
              <CourseForm
                initial={c}
                onCancel={() => setEditing(false)}
                onSaved={(next) => {
                  setCourse(next);
                  setEditing(false);
                }}
              />
            </Card>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" onClick={() => setEditing(true)}>
                ✏️ {t('courses.edit_details')}
              </Button>
              {c.lessonCount > 0 && (
                <Link
                  to={`/app/courses/${c.id}/lessons/${c.chapters.find((ch) => ch.lessons.length)!.lessons[0]!.id}`}
                  className="inline-flex min-h-11 items-center rounded-2xl px-4 font-bold text-brand-700 ring-2 ring-brand-100 hover:bg-brand-100"
                >
                  👀 {t('courses.preview')}
                </Link>
              )}
            </div>
          )}
          <Card>
            <h2 className="mb-3 text-lg font-black">{t('pictures.cover')}</h2>
            <PictureUpload<{ coverUrl: string }>
              kind="cover"
              url={c.coverUrl}
              endpoint={`/courses/${c.id}/cover`}
              label={t('pictures.cover_of', { name: c.title })}
              onChange={(r) => setCourse({ ...c, coverUrl: r?.coverUrl })}
            />
          </Card>
          <PublishPanel c={c} onChanged={setCourse} />
          <OutlineEditor c={c} onChanged={setCourse} />
          <CourseAssignments c={c} owner={c.access === 'owner'} />
          <Card className="flex flex-col gap-2 border-2 border-rose-100">
            <h2 className="font-black text-rose-800">{t('courses.danger')}</h2>
            {del.error && <Alert>{errorMessage(t, del.error)}</Alert>}
            <div>
              <ConfirmButton
                label={`🗑️ ${t('courses.delete')}`}
                question={t('courses.delete_confirm')}
                loading={del.isPending}
                onConfirm={() => del.mutate()}
              />
            </div>
          </Card>
        </>
      ) : (
        <>
          <ReaderOutline c={c} child={child} />
          {c.assignments.length > 0 && <CourseAssignments c={c} child={child} />}
        </>
      )}
    </div>
  );
}
