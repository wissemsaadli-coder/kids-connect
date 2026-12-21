import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { AssignmentSummary, ChildDetail as Detail, StudentCredentials } from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { Alert, Badge, Button, Card, PageLoader } from '../../components/ui';
import { WelcomeCards } from '../../components/WelcomeCards';
import { errorMessage } from '../../lib/errors';
import { isolate } from '../../lib/bidi';
import { CourseCard } from '../courses/parts';
import { AssignmentCard } from '../assignments/Assignments';
import { StudentBook } from '../gradebook/Gradebook';

export default function ChildDetail() {
  const { id } = useParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const labels = useLabels();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [card, setCard] = useState<StudentCredentials | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const q = useQuery({
    queryKey: ['children', id],
    queryFn: () => api<Detail>(`/children/${id}`),
  });
  const work = useQuery({
    queryKey: ['assignments', 'child', id],
    queryFn: () => api<{ items: AssignmentSummary[] }>('/assignments', { query: { child: id } }),
  });
  const reset = useMutation({
    mutationFn: () =>
      api<{ password: string; parentKey: string }>(`/children/${id}/reset-password`, {
        method: 'POST',
      }),
    onSuccess: (r) => {
      const c = q.data!.child;
      setCard({
        firstName: c.firstName,
        lastName: c.lastName,
        username: c.username ?? '',
        password: r.password,
        parentKey: r.parentKey,
      });
    },
  });
  const newKey = useMutation({
    mutationFn: () => api(`/children/${id}/parent-key`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['children', id] }),
  });
  const unlink = useMutation({
    mutationFn: () => api(`/children/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['children'] });
      navigate('/app/children', { replace: true });
    },
  });

  if (card) return <WelcomeCards cards={[card]} onClose={() => setCard(null)} />;
  if (q.isLoading) return <PageLoader />;
  if (q.error || !q.data) return <Alert>{errorMessage(t, q.error)}</Alert>;
  const { child, classes, parents, parentKey, attendance, courses } = q.data;
  const other = parents.filter((p) => !p.isMe);
  const locale = i18n.language === 'ar' ? 'ar-TN' : i18n.language;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link to="/app/children" className="font-bold text-brand-700 hover:underline">
          ← {t('children.title')}
        </Link>
        <h1 className="mt-2 text-3xl font-black">
          {child.firstName} {child.lastName}
        </h1>
        <p className="text-slate-600">
          {labels.grade(child.grade)} · <bdi dir="ltr">{child.username}</bdi>
        </p>
        <Link
          to={`/app/progress/${child.id}`}
          className="mt-3 inline-flex min-h-11 items-center rounded-2xl bg-brand-700 px-4 font-bold text-white hover:bg-brand-900"
        >
          📈 {t('progress.open')}
        </Link>
      </div>
      {(reset.error ?? newKey.error ?? unlink.error) && (
        <Alert>{errorMessage(t, reset.error ?? newKey.error ?? unlink.error)}</Alert>
      )}

      <section aria-labelledby="ch-classes" className="flex flex-col gap-3">
        <h2 id="ch-classes" className="text-xl font-black">
          {t('children.classes')}
        </h2>
        {classes.length === 0 && (
          <Card className="text-slate-600">
            {t('children.no_classes', { username: isolate(child.username ?? '') })}
          </Card>
        )}
        <ul className="grid gap-3 sm:grid-cols-2">
          {classes.map((c) => (
            <li key={c.id}>
              <Card className="flex flex-col gap-1">
                <p className="text-lg font-black">{c.name}</p>
                <p className="text-slate-600">{c.subjects.map(labels.subject).join(', ')}</p>
                {c.teacher && (
                  <p className="text-sm text-slate-500">
                    <Link to={`/app/teacher/${c.teacher.id}`} className="hover:underline">
                      {t('classes.teacher_name', {
                        name: `${c.teacher.firstName} ${c.teacher.lastName}`,
                      })}
                    </Link>
                  </p>
                )}
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="ch-courses" className="flex flex-col gap-3">
        <h2 id="ch-courses" className="text-xl font-black">
          {t('courses.title')}
        </h2>
        {courses.length === 0 ? (
          <Card className="text-slate-600">{t('children.no_courses')}</Card>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {courses.map((c) => (
              <li key={c.id}>
                <CourseCard c={c} to={`/app/courses/${c.id}?child=${child.id}`} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="ch-asg" className="flex flex-col gap-3">
        <h2 id="ch-asg" className="text-xl font-black">
          {t('asg.title')}
        </h2>
        {(work.data?.items.length ?? 0) === 0 ? (
          <Card className="text-slate-600">{t('children.no_assignments')}</Card>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {work.data!.items.map((a) => (
              <li key={a.id}>
                <AssignmentCard a={a} to={`/app/assignments/${a.id}?child=${child.id}`} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="ch-marks" className="flex flex-col gap-3">
        <h2 id="ch-marks" className="text-xl font-black">
          📊 {t('gb.marks')}
        </h2>
        <StudentBook child={child.id} />
      </section>

      <section aria-labelledby="ch-att" className="flex flex-col gap-3">
        <h2 id="ch-att" className="text-xl font-black">
          {t('children.attendance')}
        </h2>
        {attendance.length === 0 ? (
          <Card className="text-slate-600">✅ {t('children.no_absence')}</Card>
        ) : (
          <Card>
            <ul className="flex flex-col divide-y divide-slate-100">
              {attendance.map((a) => (
                <li
                  key={`${a.date}-${a.className}`}
                  className="flex items-center justify-between gap-3 py-2"
                >
                  <span>
                    {new Date(`${a.date}T12:00:00`).toLocaleDateString(locale, {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long',
                    })}
                    {a.className && <span className="text-slate-500"> · {a.className}</span>}
                  </span>
                  <Badge tone={a.status === 'absent' ? 'red' : 'amber'}>
                    {t(`classes.att_${a.status}`)}
                  </Badge>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>

      <section aria-labelledby="ch-key" className="flex flex-col gap-3">
        <h2 id="ch-key" className="text-xl font-black">
          {t('children.family')}
        </h2>
        <Card className="flex flex-col gap-3">
          <p className="text-slate-600">{t('children.key_share')}</p>
          <p className="font-mono text-2xl font-black tracking-wider" dir="ltr">
            {parentKey}
          </p>
          <p className="text-slate-600">
            {other.length
              ? t('children.also_linked', {
                  names: isolate(other.map((p) => p.firstName).join(', ')),
                })
              : t('children.only_you')}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" loading={reset.isPending} onClick={() => reset.mutate()}>
              🔄 {t('classes.reset_password')}
            </Button>
            <Button variant="ghost" loading={newKey.isPending} onClick={() => newKey.mutate()}>
              {t('classes.new_key')}
            </Button>
          </div>
        </Card>
        {confirmUnlink ? (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-rose-50 p-3">
            <p className="w-full text-rose-800">
              {t('children.unlink_confirm', { name: isolate(child.firstName) })}
            </p>
            <Button variant="danger" loading={unlink.isPending} onClick={() => unlink.mutate()}>
              {t('children.unlink')}
            </Button>
            <Button variant="ghost" onClick={() => setConfirmUnlink(false)}>
              {t('admin.cancel')}
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            className="self-start text-rose-700"
            onClick={() => setConfirmUnlink(true)}
          >
            {t('children.unlink')}
          </Button>
        )}
      </section>
    </div>
  );
}
