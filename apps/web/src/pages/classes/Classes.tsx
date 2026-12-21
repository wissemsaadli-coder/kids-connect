import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, mediaSrc } from '../../api/client';
import type { ClassSummary, Page } from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Badge, Button, Card, Field, Input, PageLoader } from '../../components/ui';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { ClassForm } from './ClassForm';
import { isolate } from '../../lib/bidi';

export function ClassCard({ c, to }: { c: ClassSummary; to?: string }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const body = (
    <Card className="flex h-full flex-col gap-2 transition hover:ring-brand-500">
      {c.coverUrl && (
        <img
          src={mediaSrc(c.coverUrl)}
          alt=""
          loading="lazy"
          className="-mx-1 -mt-1 aspect-[3/1] w-[calc(100%+0.5rem)] rounded-2xl object-cover"
        />
      )}
      <div className="flex items-start justify-between gap-2">
        <p className="text-xl font-black">{c.name}</p>
        <Badge tone={c.visibility === 'public' ? 'green' : 'slate'}>
          {t(`classes.${c.visibility}`)}
        </Badge>
      </div>
      <p className="font-bold text-brand-700">{labels.grade(c.grade)}</p>
      <div className="flex flex-wrap gap-1.5">
        {c.subjects.map((s) => (
          <Badge key={s} tone="blue">
            {labels.subject(s)}
          </Badge>
        ))}
      </div>
      <p className="mt-auto pt-2 text-sm text-slate-500">
        {c.teacher && c.access !== 'owner' && (
          <>
            {t('classes.teacher_name', {
              name: isolate(`${c.teacher.firstName} ${c.teacher.lastName}`),
            })}
            {' · '}
          </>
        )}
        {t('classes.student_count', { count: c.studentCount })} ·{' '}
        <bdi dir="ltr">{c.schoolYear}</bdi>
      </p>
    </Card>
  );
  return to ? (
    <Link to={to} className="block rounded-3xl">
      {body}
    </Link>
  ) : (
    body
  );
}

function JoinWithCode() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const join = useMutation({
    mutationFn: () =>
      api<{ class: ClassSummary }>('/classes/join', { method: 'POST', body: { code } }),
    onSuccess: () => {
      setCode('');
      void qc.invalidateQueries({ queryKey: ['classes'] });
    },
  });
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-black">🔑 {t('classes.join_code_title')}</h2>
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          join.mutate();
        }}
      >
        <div className="flex-1">
          <Field label={t('classes.join_code')} hint={t('classes.join_code_hint')}>
            {(p) => (
              <Input
                {...p}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                maxLength={8}
                autoCapitalize="characters"
                autoComplete="off"
                dir="ltr"
                className="font-mono text-xl tracking-widest"
              />
            )}
          </Field>
        </div>
        <Button
          type="submit"
          size="lg"
          loading={join.isPending}
          disabled={code.replace(/[\s-]/g, '').length !== 6}
        >
          {t('classes.join')}
        </Button>
      </form>
      {join.error && <Alert>{errorMessage(t, join.error)}</Alert>}
      {join.data && (
        <Alert tone="success">{t('classes.joined', { name: isolate(join.data.class.name) })}</Alert>
      )}
    </Card>
  );
}

/** Teachers manage their classes; directors and admins read; students see theirs. */
export default function Classes() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const isTeacher = user?.role === 'teacher';
  const isStudent = user?.role === 'student';

  const list = useQuery({
    queryKey: ['classes', 'list', archived],
    queryFn: () => api<Page<ClassSummary>>('/classes', { query: { archived, limit: 100 } }),
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black">
          {isStudent ? t('classes.my_classes') : t('classes.title')}
        </h1>
        {isTeacher && !creating && (
          <Button variant="sun" size="lg" onClick={() => setCreating(true)}>
            ➕ {t('classes.new')}
          </Button>
        )}
        {isStudent && (
          <Link
            to="/app/discover"
            className="inline-flex min-h-12 items-center rounded-2xl bg-brand-700 px-5 font-bold text-white"
          >
            🔎 {t('classes.discover')}
          </Link>
        )}
      </div>

      {creating && (
        <Card>
          <h2 className="mb-4 text-xl font-black">{t('classes.new')}</h2>
          <ClassForm
            onCancel={() => setCreating(false)}
            onSaved={(c) => {
              setCreating(false);
              navigate(`/app/classes/${c.id}`);
            }}
          />
        </Card>
      )}

      {isStudent && <JoinWithCode />}

      {!isStudent && (
        <div role="tablist" className="flex gap-2">
          {[false, true].map((a) => (
            <button
              key={String(a)}
              role="tab"
              aria-selected={archived === a}
              onClick={() => setArchived(a)}
              className={cn(
                'min-h-11 rounded-2xl px-4 font-bold',
                archived === a ? 'bg-brand-700 text-white' : 'bg-white ring-1 ring-slate-200',
              )}
            >
              {a ? t('classes.archived') : t('classes.active')}
            </button>
          ))}
        </div>
      )}

      {list.isLoading && <PageLoader />}
      {list.error && <Alert>{errorMessage(t, list.error)}</Alert>}
      {list.data?.items.length === 0 && (
        <Card className="text-center text-lg text-slate-500">
          {isTeacher && !archived
            ? t('classes.empty_teacher')
            : isStudent
              ? t('classes.empty_student')
              : t('classes.empty')}
        </Card>
      )}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.data?.items.map((c) => (
          <li key={c.id}>
            <ClassCard c={c} to={isStudent ? undefined : `/app/classes/${c.id}`} />
          </li>
        ))}
      </ul>
    </div>
  );
}
