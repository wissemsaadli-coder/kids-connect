import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type {
  ClassGradebook,
  ClassSummary,
  GradeCell,
  Page,
  StudentGradebook,
} from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Badge, Button, Card, PageLoader, Select } from '../../components/ui';
import { fraction } from '../../lib/bidi';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { buildXlsx, downloadBytes, type XlsxCell } from '../../lib/xlsx';
import { KIND_ICONS } from '../assignments/AssignmentForm';

const SCALES = [10, 20, 100] as const;

/** Green from half the scale up, amber a little below, red under that. */
function tone(value: number, scale: number) {
  const r = value / scale;
  return r >= 0.5
    ? 'text-emerald-800 bg-emerald-50'
    : r >= 0.4
      ? 'text-amber-800 bg-amber-50'
      : 'text-rose-800 bg-rose-50';
}

function CellView({ cell }: { cell: GradeCell | null | undefined }) {
  const { t } = useTranslation();
  if (cell === undefined) return <span className="text-slate-300">·</span>;
  if (cell === null)
    return (
      <span className="text-slate-400" title={t('gb.not_submitted')}>
        —
      </span>
    );
  return (
    <span
      className={cn(
        'inline-block rounded-lg px-2 py-0.5 font-bold tabular-nums',
        tone(cell.score, cell.max),
        !cell.published && 'italic opacity-70',
      )}
      title={cell.published ? undefined : t('asg.not_published')}
    >
      {cell.score}
      {cell.late && <sup aria-label={t('asg.late')}>*</sup>}
    </span>
  );
}

function ScalePicker({ scale, onChange }: { scale: number; onChange: (n: number) => void }) {
  const { t } = useTranslation();
  return (
    <label className="flex items-center gap-2 font-semibold print:hidden">
      {t('gb.scale')}
      <Select value={scale} onChange={(e) => onChange(Number(e.target.value))} className="w-24">
        {SCALES.map((s) => (
          <option key={s} value={s}>
            /{s}
          </option>
        ))}
      </Select>
    </label>
  );
}

function ClassBook() {
  const { t, i18n } = useTranslation();
  const labels = useLabels();
  const [params, setParams] = useSearchParams();
  const [scale, setScale] = useState(20);
  const classes = useQuery({
    queryKey: ['classes', 'list', false],
    queryFn: () => api<Page<ClassSummary>>('/classes', { query: { archived: false, limit: 100 } }),
  });
  const list = (classes.data?.items ?? []).filter(
    (c) => c.access === 'owner' || c.access === 'school',
  );
  const classId = params.get('class') ?? list[0]?.id ?? '';
  const book = useQuery({
    queryKey: ['gradebook', classId, scale],
    queryFn: () => api<ClassGradebook>(`/gradebook/class/${classId}`, { query: { scale } }),
    enabled: !!classId,
  });

  const exportXlsx = (b: ClassGradebook) => {
    const header: XlsxCell[] = [
      t('gb.student'),
      ...b.assignments.map((a) => `${a.title} (/${a.maxScore})`),
      ...b.subjects.map((s) => `${labels.subject(s)} (/${b.scale})`),
      `${t('gb.average')} (/${b.scale})`,
    ];
    const rows: XlsxCell[][] = b.rows.map((r) => [
      `${r.student.lastName} ${r.student.firstName}`,
      ...b.assignments.map((a) => r.cells[a.id]?.score),
      ...b.subjects.map((s) => r.bySubject[s]),
      r.average,
    ]);
    const footer: XlsxCell[] = [
      t('gb.class_average'),
      ...b.assignments.map((a) => a.average),
      ...b.subjects.map(() => undefined),
      b.classAverage,
    ];
    const bytes = buildXlsx([header, ...rows, footer], {
      sheetName: b.class.name,
      rtl: i18n.dir() === 'rtl',
    });
    downloadBytes(
      bytes,
      `${t('gb.file_name')} - ${b.class.name}.xlsx`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  };

  if (classes.isPending) return <PageLoader />;
  if (!list.length)
    return (
      <Card className="text-center text-slate-600">
        <p className="text-4xl" aria-hidden>
          📊
        </p>
        <p className="mt-2">{t('gb.no_classes')}</p>
      </Card>
    );
  const b = book.data;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <label className="flex flex-col gap-1 font-semibold">
          {t('gb.class')}
          <Select
            value={classId}
            onChange={(e) => setParams({ class: e.target.value })}
            className="min-w-56"
          >
            {list.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </label>
        <ScalePicker scale={scale} onChange={setScale} />
        <div className="ms-auto flex flex-wrap gap-2">
          <Button variant="secondary" disabled={!b} onClick={() => b && exportXlsx(b)}>
            📥 {t('gb.export_excel')}
          </Button>
          <Button variant="secondary" disabled={!b} onClick={() => window.print()}>
            🖨️ {t('gb.print')}
          </Button>
        </div>
      </div>
      {book.error && <Alert>{errorMessage(t, book.error)}</Alert>}
      {book.isPending && !!classId && <PageLoader />}
      {b && (
        <div className="print-area flex flex-col gap-3">
          <h2 className="text-xl font-black">
            <bdi>{b.class.name}</bdi> · {labels.grade(b.class.grade)}
            {b.classAverage !== undefined && (
              <span className="ms-3 text-base font-semibold text-slate-600">
                {t('gb.class_average')}: {fraction(b.classAverage, b.scale)}
              </span>
            )}
          </h2>
          {b.assignments.length === 0 ? (
            <Card className="text-slate-600">{t('gb.no_assignments')}</Card>
          ) : (
            <div className="overflow-x-auto rounded-3xl bg-white shadow-sm ring-1 ring-slate-100 print:overflow-visible print:shadow-none">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">{t('gb.title')}</caption>
                <thead>
                  <tr className="bg-slate-50 align-bottom">
                    <th scope="col" className="sticky start-0 z-10 bg-slate-50 p-3 text-start">
                      {t('gb.student')}
                    </th>
                    {b.assignments.map((a) => (
                      <th key={a.id} scope="col" className="min-w-24 p-2 text-center font-semibold">
                        <Link to={`/app/assignments/${a.id}`} className="block hover:underline">
                          <span aria-hidden>{KIND_ICONS[a.kind]}</span>{' '}
                          <bdi dir="auto">{a.title}</bdi>
                        </Link>
                        <span className="block text-xs font-normal text-slate-500">
                          {labels.subject(a.subject)} · /{a.maxScore}
                        </span>
                      </th>
                    ))}
                    {b.subjects.map((s) => (
                      <th key={s} scope="col" className="min-w-20 bg-brand-50 p-2 text-center">
                        {labels.subject(s)}
                        <span className="block text-xs font-normal">/{b.scale}</span>
                      </th>
                    ))}
                    <th scope="col" className="bg-sun-100 p-2 text-center">
                      {t('gb.average')}
                      <span className="block text-xs font-normal">/{b.scale}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((r) => (
                    <tr key={r.student.id} className="border-t border-slate-100">
                      <th
                        scope="row"
                        className="sticky start-0 z-10 bg-white p-3 text-start font-bold whitespace-nowrap"
                      >
                        <bdi>
                          {r.student.lastName} {r.student.firstName}
                        </bdi>
                      </th>
                      {b.assignments.map((a) => (
                        <td key={a.id} className="p-2 text-center">
                          <CellView cell={r.cells[a.id]} />
                        </td>
                      ))}
                      {b.subjects.map((s) => (
                        <td
                          key={s}
                          className="bg-brand-50/40 p-2 text-center font-bold tabular-nums"
                        >
                          {r.bySubject[s] ?? '—'}
                        </td>
                      ))}
                      <td className="bg-sun-100/50 p-2 text-center">
                        {r.average !== undefined ? (
                          <span
                            className={cn(
                              'rounded-lg px-2 py-0.5 font-black tabular-nums',
                              tone(r.average, b.scale),
                            )}
                          >
                            {r.average}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold">
                    <th scope="row" className="sticky start-0 z-10 bg-slate-50 p-3 text-start">
                      {t('gb.class_average')}
                    </th>
                    {b.assignments.map((a) => (
                      <td key={a.id} className="p-2 text-center tabular-nums">
                        {a.average ?? '—'}
                      </td>
                    ))}
                    {b.subjects.map((s) => (
                      <td key={s} />
                    ))}
                    <td className="p-2 text-center tabular-nums">{b.classAverage ?? '—'}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          <p className="text-sm text-slate-500">{t('gb.legend')}</p>
        </div>
      )}
    </div>
  );
}

/** A student's own marks (or a child's, for a parent). */
export function StudentBook({ child }: { child?: string }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const [scale, setScale] = useState(20);
  const q = useQuery({
    queryKey: ['gradebook', 'student', child ?? '', scale],
    queryFn: () => api<StudentGradebook>('/gradebook/student', { query: { child, scale } }),
  });
  if (q.isPending) return <PageLoader />;
  if (q.error || !q.data) return <Alert>{errorMessage(t, q.error)}</Alert>;
  const b = q.data;
  const subjects = [...new Set(b.items.map((i) => i.subject))];
  const suffix = child ? `?child=${child}` : '';
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Card className="flex items-center gap-4 py-4">
          <span className="text-4xl" aria-hidden>
            🏅
          </span>
          <div>
            <p className="text-sm font-semibold text-slate-600">{t('gb.average')}</p>
            <p className="text-3xl font-black tabular-nums">
              {b.average !== undefined ? fraction(b.average, b.scale) : '—'}
            </p>
          </div>
        </Card>
        <ScalePicker scale={scale} onChange={setScale} />
      </div>
      {subjects.length === 0 ? (
        <Card className="text-slate-600">{t('gb.no_marks')}</Card>
      ) : (
        subjects.map((s) => (
          <Card key={s} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-black">{labels.subject(s)}</h2>
              {b.bySubject[s] !== undefined && (
                <Badge tone="blue">{fraction(b.bySubject[s], b.scale)}</Badge>
              )}
            </div>
            <ul className="divide-y divide-slate-100">
              {b.items
                .filter((i) => i.subject === s)
                .map((i) => (
                  <li key={i.id}>
                    <Link
                      to={`/app/assignments/${i.id}${suffix}`}
                      className="flex items-center justify-between gap-3 py-2 hover:bg-slate-50"
                    >
                      <span>
                        <span aria-hidden>{KIND_ICONS[i.kind]}</span>{' '}
                        <bdi dir="auto">{i.title}</bdi>
                      </span>
                      {i.cell ? (
                        <span
                          className={cn(
                            'rounded-lg px-2 py-0.5 font-bold tabular-nums',
                            tone(i.cell.score, i.cell.max),
                          )}
                        >
                          {fraction(i.cell.score, i.cell.max)}
                        </span>
                      ) : (
                        <span className="text-sm text-slate-500">
                          {i.submitted ? t('asg.state.waiting') : t('gb.not_submitted')}
                        </span>
                      )}
                    </Link>
                  </li>
                ))}
            </ul>
          </Card>
        ))
      )}
    </div>
  );
}

export default function Gradebook() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isStudent = user?.role === 'student';
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-black print:hidden">
        {isStudent ? t('gb.my_marks') : t('gb.title')}
      </h1>
      {isStudent ? <StudentBook /> : <ClassBook />}
    </div>
  );
}
