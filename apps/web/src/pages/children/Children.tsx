import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { createChildSchema, GRADES, parentKeySchema } from '@kc/shared';
import { api } from '../../api/client';
import type { ChildSummary, StudentCredentials } from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { Alert, Button, Card, Field, Input, PageLoader, Select } from '../../components/ui';
import { WelcomeCards } from '../../components/WelcomeCards';
import { errorMessage } from '../../lib/errors';

function LinkWithKey({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const [key, setKey] = useState('');
  const link = useMutation({
    mutationFn: () => api('/children/link', { method: 'POST', body: { key } }),
    onSuccess: () => {
      setKey('');
      onDone();
    },
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        link.mutate();
      }}
    >
      <Field label={t('children.key')} hint={t('children.key_hint')}>
        {(p) => (
          <Input
            {...p}
            value={key}
            onChange={(e) => setKey(e.target.value.toUpperCase())}
            placeholder="KC-XXXX-XXXX"
            autoCapitalize="characters"
            autoComplete="off"
            dir="ltr"
            maxLength={14}
            className="font-mono text-xl tracking-widest"
          />
        )}
      </Field>
      {link.error && <Alert>{errorMessage(t, link.error)}</Alert>}
      <Button
        type="submit"
        size="lg"
        className="self-start"
        disabled={!parentKeySchema.safeParse({ key }).success}
        loading={link.isPending}
      >
        {t('children.link')}
      </Button>
    </form>
  );
}

function CreateChild({ onDone }: { onDone: (card: StudentCredentials) => void }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const [v, setV] = useState({ firstName: '', lastName: '', grade: '1' });
  const valid = createChildSchema.safeParse(v).success;
  const create = useMutation({
    mutationFn: () =>
      api<{ child: StudentCredentials }>('/children', {
        method: 'POST',
        body: { ...v, grade: Number(v.grade) },
      }),
    onSuccess: (r) => onDone(r.child),
  });
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t('auth.first_name')}>
          {(p) => (
            <Input
              {...p}
              value={v.firstName}
              onChange={(e) => setV({ ...v, firstName: e.target.value })}
              autoComplete="off"
            />
          )}
        </Field>
        <Field label={t('auth.last_name')}>
          {(p) => (
            <Input
              {...p}
              value={v.lastName}
              onChange={(e) => setV({ ...v, lastName: e.target.value })}
              autoComplete="off"
            />
          )}
        </Field>
        <Field label={t('classes.grade')}>
          {(p) => (
            <Select {...p} value={v.grade} onChange={(e) => setV({ ...v, grade: e.target.value })}>
              {GRADES.map((g) => (
                <option key={g} value={g}>
                  {labels.grade(g)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <p className="text-sm text-slate-500">{t('children.create_hint')}</p>
      {create.error && <Alert>{errorMessage(t, create.error)}</Alert>}
      <Button
        type="submit"
        size="lg"
        className="self-start"
        disabled={!valid}
        loading={create.isPending}
      >
        {t('children.create')}
      </Button>
    </form>
  );
}

export default function Children() {
  const { t } = useTranslation();
  const labels = useLabels();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'key' | 'create' | null>(null);
  const [card, setCard] = useState<StudentCredentials | null>(null);
  const list = useQuery({
    queryKey: ['children'],
    queryFn: () => api<{ items: ChildSummary[] }>('/children'),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['children'] });

  if (card) return <WelcomeCards cards={[card]} onClose={() => setCard(null)} />;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-black">{t('children.title')}</h1>
      {list.isLoading && <PageLoader />}
      {list.error && <Alert>{errorMessage(t, list.error)}</Alert>}
      {list.data?.items.length === 0 && !mode && (
        <Card className="text-center text-lg text-slate-600">{t('children.empty')}</Card>
      )}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.data?.items.map((c) => (
          <li key={c.id}>
            <Link to={`/app/children/${c.id}`} className="block rounded-3xl">
              <Card className="flex items-center gap-4 transition hover:ring-brand-500">
                <span
                  aria-hidden="true"
                  className="flex size-14 items-center justify-center rounded-2xl bg-rose-100 text-3xl"
                >
                  🧒
                </span>
                <div>
                  <p className="text-xl font-black">
                    {c.firstName} {c.lastName}
                  </p>
                  <p className="text-slate-500">
                    {labels.grade(c.grade)} · {t('children.class_count', { count: c.classCount })}
                  </p>
                </div>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
      <Card className="flex flex-col gap-4">
        <h2 className="text-xl font-black">➕ {t('dash.parent_add_child')}</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button
            variant={mode === 'key' ? 'primary' : 'secondary'}
            onClick={() => setMode(mode === 'key' ? null : 'key')}
          >
            🔑 {t('children.with_key')}
          </Button>
          <Button
            variant={mode === 'create' ? 'primary' : 'secondary'}
            onClick={() => setMode(mode === 'create' ? null : 'create')}
          >
            ✨ {t('children.new_account')}
          </Button>
        </div>
        {mode === 'key' && (
          <LinkWithKey
            onDone={() => {
              setMode(null);
              refresh();
            }}
          />
        )}
        {mode === 'create' && (
          <CreateChild
            onDone={(c) => {
              setMode(null);
              refresh();
              setCard(c);
            }}
          />
        )}
      </Card>
    </div>
  );
}
