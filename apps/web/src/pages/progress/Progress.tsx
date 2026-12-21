import { Link, useParams } from 'react-router';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Language } from '@kc/shared';
import { api } from '../../api/client';
import { useReference } from '../../api/hooks';
import { useAuth } from '../../auth/AuthContext';
import { BarTable } from '../../components/BarTable';
import { Alert, Card, Field, PageLoader, Select } from '../../components/ui';
import { errorMessage } from '../../lib/errors';

interface ProgressData {
  student: { id: string; firstName: string; lastName: string; grade?: number };
  classes: { id: string; name: string }[];
  scale: number;
  average?: number;
  bySubject: Record<string, number>;
  trend: { month: string; average: number; marks: number }[];
  work: { done: number; toDo: number; missed: number; total: number };
  recentMarks: { id: string; title: string; subject: string; score: number; max: number }[];
  courses: {
    id: string;
    title: string;
    subject: string;
    progress?: { done: number; total: number };
  }[];
  attendance: {
    present: number;
    absent: number;
    late: number;
    recent: { date: string; status: 'absent' | 'late' }[];
  };
  rewards?: { points: number; level: number; badges: unknown[] };
}

/**
 * How a pupil is doing, in one page: for the pupil ("me"), their parents,
 * their teachers and the school director.
 */
export default function Progress() {
  const { id = 'me' } = useParams();
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const locale = lang === 'ar' ? 'ar-TN' : lang;
  const reference = useReference();
  const [scale, setScale] = useState(20);
  const studentId = id === 'me' ? user?.id : id;
  const q = useQuery({
    queryKey: ['progress', studentId, scale],
    queryFn: () => api<ProgressData>(`/progress/${studentId}`, { query: { scale } }),
    enabled: !!studentId,
  });
  if (q.isPending) return <PageLoader />;
  if (q.error) return <Alert>{errorMessage(t, q.error)}</Alert>;
  const d = q.data;
  const num = (n: number | undefined) =>
    n === undefined ? '–' : n.toLocaleString(locale, { maximumFractionDigits: 2 });
  const subject = (code: string) =>
    reference.data?.subjects.find((s) => s.code === code)?.name[lang] ?? code;
  const month = (m: string) =>
    new Date(`${m}-15T12:00:00Z`).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  const self = user?.role === 'student';
  const work: [string, string, number][] = [
    ['✅', t('progress.done'), d.work.done],
    ['📝', t('progress.to_do'), d.work.toDo],
    ['⏰', t('progress.missed'), d.work.missed],
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black">
            📈 {self ? t('progress.my_title') : t('progress.title', { name: d.student.firstName })}
          </h1>
          {d.classes.length > 0 && (
            <p className="text-slate-600">{d.classes.map((c) => c.name).join(' · ')}</p>
          )}
        </div>
        <div className="w-40">
          <Field label={t('gb.scale')}>
            {(p) => (
              <Select {...p} value={scale} onChange={(e) => setScale(Number(e.target.value))}>
                {[10, 20, 100].map((s) => (
                  <option key={s} value={s}>
                    / {s}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-sm text-slate-600">{t('progress.average')}</p>
          <p className="text-4xl font-black text-brand-900">
            {num(d.average)} <span className="text-xl text-slate-500">/ {d.scale}</span>
          </p>
        </Card>
        {work.map(([icon, label, n]) => (
          <Card key={label}>
            <p className="text-sm text-slate-600">
              <span aria-hidden="true">{icon} </span>
              {label}
            </p>
            <p className="text-4xl font-black text-brand-900">{num(n)}</p>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 text-lg font-black">{t('progress.by_subject')}</h2>
          <BarTable
            caption={t('progress.by_subject')}
            labelHeader={t('school.subject')}
            valueHeader={t('progress.average')}
            empty={t('progress.no_marks')}
            max={d.scale}
            rows={Object.entries(d.bySubject).map(([code, v]) => ({
              key: code,
              label: subject(code),
              value: v,
              display: `${num(v)} / ${d.scale}`,
            }))}
          />
        </Card>
        <Card>
          <h2 className="mb-3 text-lg font-black">{t('progress.trend')}</h2>
          <BarTable
            caption={t('progress.trend')}
            labelHeader={t('progress.month')}
            valueHeader={t('progress.average')}
            empty={t('progress.no_marks')}
            max={d.scale}
            rows={d.trend.map((m) => ({
              key: m.month,
              label: month(m.month),
              value: m.average,
              display: `${num(m.average)} / ${d.scale}`,
              hint: t('school.marks_count', { count: m.marks }),
            }))}
          />
        </Card>
        <Card>
          <h2 className="mb-3 text-lg font-black">{t('progress.courses')}</h2>
          <BarTable
            caption={t('progress.courses')}
            labelHeader={t('progress.course')}
            valueHeader={t('progress.course_progress')}
            empty={t('progress.no_courses')}
            max={100}
            rows={d.courses.map((c) => {
              const pct = c.progress?.total
                ? Math.round((c.progress.done / c.progress.total) * 100)
                : 0;
              return { key: c.id, label: c.title, value: pct, display: `${num(pct)} %` };
            })}
          />
        </Card>
        <Card>
          <h2 className="mb-3 text-lg font-black">{t('progress.recent')}</h2>
          {d.recentMarks.length === 0 ? (
            <p className="text-slate-500">{t('progress.no_marks')}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {d.recentMarks.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2">
                  <span>
                    <Link to={`/app/assignments/${m.id}`} className="font-semibold hover:underline">
                      {m.title}
                    </Link>
                    <span className="block text-sm text-slate-500">{subject(m.subject)}</span>
                  </span>
                  <span className="font-bold tabular-nums">
                    {num(Math.round((m.score / m.max) * d.scale * 100) / 100)} / {d.scale}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <h2 className="mb-3 text-lg font-black">{t('progress.attendance')}</h2>
          <dl className="grid grid-cols-3 gap-2 text-center">
            {(['present', 'late', 'absent'] as const).map((k) => (
              <div key={k} className="rounded-2xl bg-slate-50 p-3">
                <dt className="text-sm text-slate-600">{t(`progress.${k}`)}</dt>
                <dd className="text-2xl font-black">{num(d.attendance[k])}</dd>
              </div>
            ))}
          </dl>
          {d.attendance.recent.length > 0 && (
            <ul className="mt-3 text-sm text-slate-600">
              {d.attendance.recent.map((r) => (
                <li key={`${r.date}-${r.status}`}>
                  {new Date(`${r.date}T12:00:00Z`).toLocaleDateString(locale)} ·{' '}
                  {t(`progress.${r.status}`)}
                </li>
              ))}
            </ul>
          )}
        </Card>
        {d.rewards && (
          <Card>
            <h2 className="mb-3 text-lg font-black">{t('progress.rewards')}</h2>
            <p className="text-3xl font-black text-brand-900">
              ⭐ {num(d.rewards.points)}{' '}
              <span className="text-base font-semibold text-slate-600">
                {t('progress.badges', { count: d.rewards.badges.length })}
              </span>
            </p>
          </Card>
        )}
      </div>
    </div>
  );
}
