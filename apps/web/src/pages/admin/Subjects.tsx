import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { GRADES, type Grade, type Language, type LocalizedText } from '@kc/shared';
import { api } from '../../api/client';
import { useReference } from '../../api/hooks';
import { Alert, Badge, Button, Card, Field, Input, PageLoader } from '../../components/ui';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';

interface Subject {
  code: string;
  name: LocalizedText;
  grades: Grade[];
  active: boolean;
  order: number;
}

function SubjectRow({
  s,
  first,
  last,
  onMove,
}: {
  s: Subject;
  first: boolean;
  last: boolean;
  onMove: (dir: -1 | 1) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const qc = useQueryClient();
  const reference = useReference();
  const [edit, setEdit] = useState<Subject | null>(null);
  const save = useMutation({
    mutationFn: (patch: Partial<Subject>) =>
      api(`/admin/subjects/${s.code}`, { method: 'PATCH', body: patch }),
    onSuccess: () => {
      setEdit(null);
      void qc.invalidateQueries({ queryKey: ['admin', 'subjects'] });
      void qc.invalidateQueries({ queryKey: ['reference'] });
    },
  });
  const gradeLabel = (g: Grade) =>
    reference.data?.grades.find((x) => x.value === g)?.label[lang] ?? String(g);
  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-lg font-bold">{s.name[lang]}</span>
        <Badge tone={s.active ? 'green' : 'red'}>
          {s.active ? t('admin.active') : t('subjects.hidden')}
        </Badge>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {s.grades.map((g) => (
          <Badge key={g} tone="blue">
            {gradeLabel(g)}
          </Badge>
        ))}
      </div>
      {save.error && <Alert>{errorMessage(t, save.error)}</Alert>}
      {edit ? (
        <SubjectForm
          initial={edit}
          loading={save.isPending}
          onCancel={() => setEdit(null)}
          onSubmit={(v) => save.mutate(v)}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => setEdit(s)}>
            ✏️ {t('subjects.edit')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={save.isPending}
            onClick={() => save.mutate({ active: !s.active })}
          >
            {s.active ? t('subjects.hide') : t('subjects.show')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={first}
            onClick={() => onMove(-1)}
            aria-label={t('subjects.up', { name: s.name[lang] })}
          >
            ▲
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={last}
            onClick={() => onMove(1)}
            aria-label={t('subjects.down', { name: s.name[lang] })}
          >
            ▼
          </Button>
        </div>
      )}
    </li>
  );
}

type SubjectInput = { name: LocalizedText; grades: Grade[] };

/** Names in the three languages and the grades where the subject is taught. */
function SubjectForm({
  initial,
  loading,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: SubjectInput;
  loading?: boolean;
  submitLabel?: string;
  onSubmit: (v: SubjectInput) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const reference = useReference();
  const [edit, setEdit] = useState<SubjectInput>(initial);
  const gradeLabel = (g: Grade) =>
    reference.data?.grades.find((x) => x.value === g)?.label[lang] ?? String(g);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ name: edit.name, grades: [...edit.grades].sort() });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        {(['ar', 'fr', 'en'] as const).map((l) => (
          <Field key={l} label={t(`subjects.name_${l}`)}>
            {(p) => (
              <Input
                {...p}
                dir={l === 'ar' ? 'rtl' : 'ltr'}
                value={edit.name[l]}
                minLength={2}
                maxLength={60}
                required
                onChange={(e) => setEdit({ ...edit, name: { ...edit.name, [l]: e.target.value } })}
              />
            )}
          </Field>
        ))}
      </div>
      <fieldset>
        <legend className="mb-2 font-semibold text-slate-700">{t('subjects.grades')}</legend>
        <div className="flex flex-wrap gap-2">
          {GRADES.map((g) => {
            const on = edit.grades.includes(g);
            return (
              <button
                key={g}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  setEdit({
                    ...edit,
                    grades: on ? edit.grades.filter((x) => x !== g) : [...edit.grades, g],
                  })
                }
                className={cn(
                  'min-h-11 rounded-2xl px-4 font-bold ring-2',
                  on ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white ring-slate-200',
                )}
              >
                {gradeLabel(g)}
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="flex gap-2">
        <Button type="submit" loading={loading} disabled={!edit.grades.length}>
          {submitLabel ?? t('admin.save')}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('admin.cancel')}
        </Button>
      </div>
    </form>
  );
}

function AddSubject() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const add = useMutation({
    mutationFn: (v: SubjectInput) => api('/admin/subjects', { method: 'POST', body: v }),
    onSuccess: () => {
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ['admin', 'subjects'] });
      void qc.invalidateQueries({ queryKey: ['reference'] });
    },
  });
  return (
    <Card>
      {open ? (
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-black">{t('subjects.add')}</h2>
          {add.error && <Alert>{errorMessage(t, add.error)}</Alert>}
          <SubjectForm
            initial={{ name: { ar: '', fr: '', en: '' }, grades: [] }}
            submitLabel={t('subjects.add')}
            loading={add.isPending}
            onCancel={() => setOpen(false)}
            onSubmit={(v) => add.mutate(v)}
          />
        </div>
      ) : (
        <Button className="w-fit" onClick={() => setOpen(true)}>
          ➕ {t('subjects.add')}
        </Button>
      )}
    </Card>
  );
}

export default function Subjects() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['admin', 'subjects'],
    queryFn: () => api<{ items: Subject[] }>('/admin/subjects'),
  });
  const reorder = useMutation({
    mutationFn: async (list: Subject[]) => {
      // Renumber every subject so the order is clean.
      for (const [i, s] of list.entries())
        if (s.order !== i)
          await api(`/admin/subjects/${s.code}`, { method: 'PATCH', body: { order: i } });
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['admin', 'subjects'] });
      void qc.invalidateQueries({ queryKey: ['reference'] });
    },
  });
  const items = q.data?.items ?? [];
  const move = (i: number, dir: -1 | 1) => {
    const list = [...items];
    [list[i], list[i + dir]] = [list[i + dir]!, list[i]!];
    reorder.mutate(list);
  };
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <h1 className="text-3xl font-black">📘 {t('subjects.title')}</h1>
      <Alert tone="info">{t('subjects.intro')}</Alert>
      {q.error && <Alert>{errorMessage(t, q.error)}</Alert>}
      {reorder.error && <Alert>{errorMessage(t, reorder.error)}</Alert>}
      <AddSubject />
      {q.isPending ? (
        <PageLoader />
      ) : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {items.map((s, i) => (
              <SubjectRow
                key={s.code}
                s={s}
                first={i === 0}
                last={i === items.length - 1}
                onMove={(dir) => move(i, dir)}
              />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
