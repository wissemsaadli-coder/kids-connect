import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Language } from '@kc/shared';
import { api } from '../../api/client';
import { useReference } from '../../api/hooks';
import type { School } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { BarTable } from '../../components/BarTable';
import { Alert, Badge, Card, PageLoader } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { SchoolProfile } from './SchoolProfile';

interface Measure {
  average?: number;
  completion?: number;
  marks: number;
}

export interface SchoolStats {
  school: School;
  totals: {
    teachers: number;
    pendingTeachers: number;
    classes: number;
    students: number;
    assignments: number;
    courses: number;
  } & Measure;
  byGrade: ({ grade: number } & Measure)[];
  bySubject: ({ subject: string } & Measure)[];
  teachers: ({
    id: string;
    firstName: string;
    lastName: string;
    status: 'active' | 'suspended';
    subjects: string[];
    classes: number;
    students: number;
    courses: number;
    assignments: number;
  } & Measure)[];
}

/** Average out of 100 shown on the 20-point scale Tunisian schools use. */
const on20 = (n: number | undefined) =>
  n === undefined ? undefined : Math.round((n / 5) * 100) / 100;

/**
 * A school at a glance: for its director (always their own school) and for
 * admins (the school in ?schoolId=).
 */
export function SchoolOverview({ schoolId }: { schoolId?: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const reference = useReference();
  const q = useQuery({
    queryKey: ['school', 'stats', schoolId ?? 'own'],
    queryFn: () => api<SchoolStats>('/school/stats', { query: { schoolId } }),
  });
  if (q.isPending) return <PageLoader />;
  if (q.error) return <Alert>{errorMessage(t, q.error)}</Alert>;
  const d = q.data;
  const fmt = (n: number | undefined, suffix = '') =>
    n === undefined ? '–' : `${n.toLocaleString(lang === 'ar' ? 'ar-TN' : lang)}${suffix}`;
  const subject = (code: string) =>
    reference.data?.subjects.find((s) => s.code === code)?.name[lang] ?? code;
  const grade = (g: number) =>
    reference.data?.grades.find((x) => x.value === g)?.label[lang] ?? String(g);
  const tiles: [string, string, number][] = [
    ['🧑‍🏫', t('school.teachers'), d.totals.teachers],
    ['🏫', t('school.classes'), d.totals.classes],
    ['👧', t('school.pupils'), d.totals.students],
    ['📚', t('school.courses'), d.totals.courses],
    ['🧩', t('school.assignments'), d.totals.assignments],
  ];
  const measureRows = <T extends Measure>(
    rows: T[],
    key: (r: T) => string,
    label: (r: T) => string,
    which: 'average' | 'completion',
  ) =>
    rows.map((r) => ({
      key: key(r),
      label: label(r),
      value: which === 'average' ? on20(r.average) : r.completion,
      display: which === 'average' ? `${fmt(on20(r.average))} / 20` : fmt(r.completion, ' %'),
      hint: t('school.marks_count', { count: r.marks }),
    }));

  return (
    <div className="flex flex-col gap-6">
      <h2 className="text-2xl font-black">
        {lang === 'ar' && d.school.nameAr ? d.school.nameAr : d.school.name}
      </h2>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map(([icon, label, n]) => (
          <div key={label} className="rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
            <dt className="text-sm text-slate-600">
              <span aria-hidden="true">{icon} </span>
              {label}
            </dt>
            <dd className="text-3xl font-black text-brand-900">{fmt(n)}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <p className="text-sm text-slate-600">{t('school.average')}</p>
          <p className="text-4xl font-black text-brand-900">
            {fmt(on20(d.totals.average))} <span className="text-xl text-slate-500">/ 20</span>
          </p>
        </Card>
        <Card>
          <p className="text-sm text-slate-600">{t('school.completion')}</p>
          <p className="text-4xl font-black text-brand-900">{fmt(d.totals.completion, ' %')}</p>
          <p className="text-sm text-slate-500">{t('school.completion_help')}</p>
        </Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="mb-3 text-lg font-black">{t('school.by_grade')}</h3>
          <BarTable
            caption={t('school.by_grade')}
            labelHeader={t('school.grade')}
            valueHeader={t('school.average')}
            empty={t('school.no_marks')}
            max={20}
            rows={measureRows(
              d.byGrade,
              (r) => String(r.grade),
              (r) => grade(r.grade),
              'average',
            )}
          />
        </Card>
        <Card>
          <h3 className="mb-3 text-lg font-black">{t('school.by_subject')}</h3>
          <BarTable
            caption={t('school.by_subject')}
            labelHeader={t('school.subject')}
            valueHeader={t('school.average')}
            empty={t('school.no_marks')}
            max={20}
            rows={measureRows(
              d.bySubject,
              (r) => r.subject,
              (r) => subject(r.subject),
              'average',
            )}
          />
        </Card>
        <Card className="lg:col-span-2">
          <h3 className="mb-3 text-lg font-black">{t('school.completion_by_subject')}</h3>
          <BarTable
            caption={t('school.completion_by_subject')}
            labelHeader={t('school.subject')}
            valueHeader={t('school.completion')}
            empty={t('school.no_marks')}
            max={100}
            rows={measureRows(
              d.bySubject,
              (r) => r.subject,
              (r) => subject(r.subject),
              'completion',
            )}
          />
        </Card>
      </div>
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-black">{t('school.teacher_table')}</h3>
          <Link
            to="/app/teachers"
            className="font-bold text-brand-700 underline underline-offset-4"
          >
            {t('school.manage_teachers')}
          </Link>
        </div>
        {d.teachers.length === 0 ? (
          <p className="text-slate-500">{t('school.no_teachers')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-start text-sm">
              <caption className="sr-only">{t('school.teacher_table')}</caption>
              <thead className="text-slate-600">
                <tr className="border-b border-slate-200">
                  <th scope="col" className="py-2 text-start">
                    {t('school.teacher')}
                  </th>
                  <th scope="col" className="text-end">
                    {t('school.classes')}
                  </th>
                  <th scope="col" className="text-end">
                    {t('school.pupils')}
                  </th>
                  <th scope="col" className="text-end">
                    {t('school.courses')}
                  </th>
                  <th scope="col" className="text-end">
                    {t('school.assignments')}
                  </th>
                  <th scope="col" className="text-end">
                    {t('school.average')}
                  </th>
                  <th scope="col" className="text-end">
                    {t('school.completion')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.teachers.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 tabular-nums">
                    <th scope="row" className="py-2 text-start font-semibold">
                      <Link to={`/app/teacher/${r.id}`} className="hover:underline">
                        {r.firstName} {r.lastName}
                      </Link>{' '}
                      {r.status === 'suspended' && <Badge tone="amber">{t('school.left')}</Badge>}
                    </th>
                    <td className="text-end">{fmt(r.classes)}</td>
                    <td className="text-end">{fmt(r.students)}</td>
                    <td className="text-end">{fmt(r.courses)}</td>
                    <td className="text-end">{fmt(r.assignments)}</td>
                    <td className="text-end">{fmt(on20(r.average))}</td>
                    <td className="text-end">{fmt(r.completion, ' %')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/** Page wrapper: directors see their own school, admins the one they picked. */
export default function SchoolPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const schoolId = user?.role === 'admin' ? (params.get('schoolId') ?? undefined) : undefined;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-black">📈 {t('school.title')}</h1>
      {user?.role === 'admin' && !schoolId ? (
        <Alert tone="info">
          {t('school.pick')}{' '}
          <Link to="/app/schools" className="font-bold underline">
            {t('nav.schools')}
          </Link>
        </Alert>
      ) : (
        <>
          <SchoolOverview schoolId={schoolId} />
          <SchoolProfile schoolId={schoolId} />
        </>
      )}
    </div>
  );
}
