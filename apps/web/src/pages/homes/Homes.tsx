import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  HOME_DESCRIPTION_MAX,
  HOME_NAME_MAX,
  createHomeSchema,
  type HomeSummary,
} from '@kc/shared';
import { api } from '../../api/client';
import type { ClassSummary, Page } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Badge, Button, Card, Field, Input, PageLoader } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { cn } from '../../lib/cn';
import { ReportsList } from './parts';

export interface HomeFormValue {
  name: string;
  description: string;
  classes: string[];
  commentApproval: boolean;
}

/** Name, classes and the comment switch; used to create a Home and in its settings. */
export function HomeForm({
  initial,
  submitLabel,
  onSubmit,
  pending,
  error,
}: {
  initial: HomeFormValue;
  submitLabel: string;
  onSubmit: (v: HomeFormValue) => void;
  pending: boolean;
  error: unknown;
}) {
  const { t } = useTranslation();
  const [v, setV] = useState(initial);
  const classes = useQuery({
    queryKey: ['classes', 'list', false],
    queryFn: () => api<Page<ClassSummary>>('/classes', { query: { archived: false, limit: 100 } }),
  });
  const list = classes.data?.items ?? [];
  const valid = createHomeSchema.safeParse(v).success;
  const toggle = (id: string) =>
    setV((o) => ({
      ...o,
      classes: o.classes.includes(id) ? o.classes.filter((c) => c !== id) : [...o.classes, id],
    }));
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(v);
      }}
    >
      <Field label={t('home.name')}>
        {(p) => (
          <Input
            {...p}
            value={v.name}
            maxLength={HOME_NAME_MAX}
            placeholder={t('home.name_placeholder')}
            onChange={(e) => setV({ ...v, name: e.target.value })}
          />
        )}
      </Field>
      <Field label={t('home.description')}>
        {(p) => (
          <Input
            {...p}
            value={v.description}
            maxLength={HOME_DESCRIPTION_MAX}
            onChange={(e) => setV({ ...v, description: e.target.value })}
          />
        )}
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold text-slate-700">{t('home.classes')}</legend>
        {classes.isSuccess && list.length === 0 && (
          <p className="text-slate-500">{t('ann.no_classes')}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {list.map((c) => {
            const on = v.classes.includes(c.id);
            return (
              <label
                key={c.id}
                className={cn(
                  'flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl px-4 font-semibold ring-2 transition',
                  on ? 'bg-brand-50 text-brand-900 ring-brand-500' : 'ring-slate-200',
                )}
              >
                <input
                  type="checkbox"
                  className="size-5 accent-brand-700"
                  checked={on}
                  onChange={() => toggle(c.id)}
                />
                {c.name}
              </label>
            );
          })}
        </div>
      </fieldset>
      <label className="flex min-h-11 cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="size-5 accent-brand-700"
          checked={v.commentApproval}
          onChange={(e) => setV({ ...v, commentApproval: e.target.checked })}
        />
        <span>
          <span className="font-semibold">{t('home.comment_approval')}</span>
          <span className="block text-sm text-slate-500">{t('home.comment_approval_hint')}</span>
        </span>
      </label>
      {!!error && <Alert>{errorMessage(t, error)}</Alert>}
      <Button type="submit" className="self-start" disabled={!valid} loading={pending}>
        {submitLabel}
      </Button>
    </form>
  );
}

function HomeCard({ h, moderator }: { h: HomeSummary; moderator: boolean }) {
  const { t } = useTranslation();
  return (
    <Link
      to={`/app/homes/${h.id}`}
      className="flex flex-col gap-3 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-100 transition hover:ring-2 hover:ring-brand-500"
    >
      <div className="flex items-start gap-3">
        <span className="text-4xl" aria-hidden>
          🏡
        </span>
        <div className="min-w-0 flex-1">
          <h2 dir="auto" className="text-lg font-extrabold">
            {h.name}
          </h2>
          <p className="text-sm text-slate-500">
            {t('home.by', { name: `${h.teacher.firstName} ${h.teacher.lastName}` })}
          </p>
        </div>
      </div>
      {h.description && (
        <p dir="auto" className="text-slate-700">
          {h.description}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {h.classes.map((c) => (
          <Badge key={c.id} tone="blue">
            {c.name}
          </Badge>
        ))}
        {h.children?.map((c) => (
          <Badge key={c} tone="green">
            👧 {c}
          </Badge>
        ))}
        {moderator && !!h.pending && (
          <Badge tone="amber">⏳ {t('home.waiting_n', { count: h.pending })}</Badge>
        )}
        {moderator && !!h.openReports && (
          <Badge tone="red">🚩 {t('home.reports_n', { count: h.openReports })}</Badge>
        )}
      </div>
    </Link>
  );
}

export default function Homes() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const isTeacher = user?.role === 'teacher';
  const moderator = ['teacher', 'director', 'admin'].includes(user?.role ?? '');
  const homes = useQuery({
    queryKey: ['homes', 'list'],
    queryFn: () => api<{ items: HomeSummary[] }>('/homes'),
  });
  const create = useMutation({
    mutationFn: (v: HomeFormValue) =>
      api<{ home: HomeSummary }>('/homes', {
        method: 'POST',
        body: { ...v, description: v.description || undefined },
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['homes'] });
      void navigate(`/app/homes/${r.home.id}`);
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold">🏡 {t('home.title')}</h1>
        {isTeacher && !creating && (
          <Button variant="secondary" onClick={() => setCreating(true)}>
            ➕ {t('home.new')}
          </Button>
        )}
      </div>
      <p className="text-slate-600">{t(`home.intro_${user?.role ?? 'student'}`)}</p>
      {creating && (
        <Card>
          <h2 className="mb-4 text-xl font-extrabold">➕ {t('home.new')}</h2>
          <HomeForm
            initial={{ name: '', description: '', classes: [], commentApproval: false }}
            submitLabel={t('home.create')}
            onSubmit={(v) => create.mutate(v)}
            pending={create.isPending}
            error={create.error}
          />
        </Card>
      )}
      {(user?.role === 'director' || user?.role === 'admin') && <ReportsList showHome />}
      {homes.isPending ? (
        <PageLoader />
      ) : homes.isError ? (
        <Alert>{errorMessage(t, homes.error)}</Alert>
      ) : homes.data.items.length === 0 ? (
        <Card>
          <p className="text-center text-slate-500">{t('home.none')}</p>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {homes.data.items.map((h) => (
            <HomeCard key={h.id} h={h} moderator={moderator} />
          ))}
        </div>
      )}
    </div>
  );
}
