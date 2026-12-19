import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { CourseProgress, LessonView as Lesson } from '../../api/types';
import { Alert, Badge, Button, Card, PageLoader } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { Block, ProgressBar } from './parts';

interface LessonResponse {
  lesson: Lesson;
  course: { id: string; title: string; subject: string; access: string };
}

export default function LessonView() {
  const { id, lessonId } = useParams();
  const [params] = useSearchParams();
  const child = params.get('child');
  const suffix = child ? `?child=${child}` : '';
  const { t } = useTranslation();
  const qc = useQueryClient();
  const key = ['courses', 'lesson', id, lessonId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<LessonResponse>(`/courses/${id}/lessons/${lessonId}`),
  });
  const toggle = useMutation({
    mutationFn: (done: boolean) =>
      api<{ done: boolean; progress: CourseProgress }>(`/courses/${id}/lessons/${lessonId}/done`, {
        method: done ? 'POST' : 'DELETE',
      }),
    onSuccess: (r) => {
      qc.setQueryData<LessonResponse>(key, (old) =>
        old ? { ...old, lesson: { ...old.lesson, done: r.done } } : old,
      );
      void qc.invalidateQueries({ queryKey: ['courses', 'detail', id] });
      void qc.invalidateQueries({ queryKey: ['courses', 'list'] });
    },
  });

  if (q.isPending) return <PageLoader />;
  if (q.error || !q.data) return <Alert>{errorMessage(t, q.error)}</Alert>;
  const { lesson: l, course } = q.data;
  const isStudent = course.access === 'student';
  const progress = toggle.data?.progress;

  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link
          to={`/app/courses/${course.id}${suffix}`}
          className="font-bold text-brand-700 hover:underline"
        >
          ← {course.title}
        </Link>
        <div className="flex flex-wrap items-center gap-2 text-slate-600">
          {l.chapter && (
            <span dir="auto" className="font-semibold">
              {l.chapter.title}
            </span>
          )}
          <Badge tone="blue">{t('courses.lesson_of', { n: l.position, total: l.total })}</Badge>
          {course.access === 'owner' && (
            <Link
              to={`/app/courses/${course.id}/lessons/${l.id}/edit`}
              className="font-bold text-brand-700 hover:underline"
            >
              ✏️ {t('courses.edit_lesson')}
            </Link>
          )}
        </div>
        <h1 dir="auto" className="text-3xl font-black sm:text-4xl">
          {l.title}
        </h1>
      </div>

      {l.blocks.length === 0 ? (
        <Card className="text-slate-600">{t('courses.lesson_empty')}</Card>
      ) : (
        <div className="flex flex-col gap-5">
          {l.blocks.map((b, i) => (
            <Block key={i} b={b} />
          ))}
        </div>
      )}

      {isStudent && (
        <Card className="flex flex-col items-center gap-3 bg-emerald-50 text-center">
          {l.done ? (
            <>
              <p className="text-2xl font-black text-emerald-800">✅ {t('courses.lesson_done')}</p>
              <Button
                variant="ghost"
                size="sm"
                loading={toggle.isPending}
                onClick={() => toggle.mutate(false)}
              >
                {t('courses.mark_not_done')}
              </Button>
            </>
          ) : (
            <Button size="lg" loading={toggle.isPending} onClick={() => toggle.mutate(true)}>
              ✅ {t('courses.mark_done')}
            </Button>
          )}
          {progress && (
            <div className="w-full max-w-sm">
              <ProgressBar progress={progress} />
            </div>
          )}
          {toggle.error && <Alert>{errorMessage(t, toggle.error)}</Alert>}
        </Card>
      )}

      <nav aria-label={t('courses.lesson_nav')} className="grid gap-3 sm:grid-cols-2">
        {l.previous ? (
          <Link
            to={`/app/courses/${course.id}/lessons/${l.previous.id}${suffix}`}
            className="flex min-h-14 flex-col justify-center rounded-2xl bg-white p-3 ring-2 ring-slate-100 hover:ring-brand-500"
          >
            <span className="text-sm text-slate-500">{t('common.previous')}</span>
            <span dir="auto" className="font-bold">
              {l.previous.title}
            </span>
          </Link>
        ) : (
          <span />
        )}
        {l.next && (
          <Link
            to={`/app/courses/${course.id}/lessons/${l.next.id}${suffix}`}
            className="flex min-h-14 flex-col justify-center rounded-2xl bg-brand-700 p-3 text-end text-white hover:bg-brand-900"
          >
            <span className="text-sm opacity-80">{t('common.next')}</span>
            <span dir="auto" className="font-bold">
              {l.next.title}
            </span>
          </Link>
        )}
      </nav>
    </article>
  );
}
