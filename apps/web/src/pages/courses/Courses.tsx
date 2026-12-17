import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { CourseSummary } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Button, Card, PageLoader } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { CourseForm } from './CourseForm';
import { CourseCard } from './parts';

/** Teachers manage their courses; directors and admins read; students see theirs with progress. */
export default function Courses() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const isTeacher = user?.role === 'teacher';
  const isStudent = user?.role === 'student';
  const list = useQuery({
    queryKey: ['courses', 'list'],
    queryFn: () => api<{ items: CourseSummary[] }>('/courses'),
  });

  if (list.isPending) return <PageLoader />;
  const items = list.data?.items ?? [];
  const started = items.filter((c) => c.progress && c.progress.done < c.progress.total);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black">
          {isStudent ? t('courses.my_courses') : t('courses.title')}
        </h1>
        {isTeacher && !creating && (
          <Button variant="sun" size="lg" onClick={() => setCreating(true)}>
            ➕ {t('courses.new')}
          </Button>
        )}
      </div>
      {list.error && <Alert>{errorMessage(t, list.error)}</Alert>}

      {creating && (
        <Card>
          <h2 className="mb-4 text-xl font-black">{t('courses.new')}</h2>
          <CourseForm
            onCancel={() => setCreating(false)}
            onSaved={(c) => navigate(`/app/courses/${c.id}`)}
          />
        </Card>
      )}

      {isStudent && started.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-black">▶️ {t('courses.continue')}</h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {started.slice(0, 3).map((c) => (
              <li key={c.id}>
                <CourseCard c={c} to={`/app/courses/${c.id}`} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {items.length === 0 ? (
        <Card className="text-center text-slate-600">
          <p className="text-4xl" aria-hidden>
            📚
          </p>
          <p className="mt-2">
            {isTeacher
              ? t('courses.empty_teacher')
              : isStudent
                ? t('courses.empty_student')
                : t('courses.empty')}
          </p>
        </Card>
      ) : (
        <section className="flex flex-col gap-3">
          {isStudent && started.length > 0 && (
            <h2 className="text-xl font-black">{t('courses.all')}</h2>
          )}
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((c) => (
              <li key={c.id}>
                <CourseCard c={c} to={`/app/courses/${c.id}`} showStatus={!isStudent} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
