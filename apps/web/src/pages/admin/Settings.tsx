import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Settings as SettingsT } from '../../api/types';
import { Alert, Button, Card, Field, Input, PageLoader } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { MailSettings } from './MailSettings';

export default function Settings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => api<{ settings: SettingsT }>('/admin/settings'),
  });
  const [draft, setDraft] = useState<SettingsT | null>(null);
  useEffect(() => {
    if (query.data) setDraft(query.data.settings);
  }, [query.data]);

  const save = useMutation({
    mutationFn: (s: SettingsT) =>
      api<{ settings: SettingsT }>('/admin/settings', { method: 'PATCH', body: s }),
    onSuccess: (r) => qc.setQueryData(['admin', 'settings'], r),
  });

  if (query.isLoading || !draft) return <PageLoader />;
  const keys = Object.keys(draft) as (keyof SettingsT)[];

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="text-3xl font-black">{t('admin.settings_title')}</h1>
      {save.isSuccess && <Alert tone="success">{t('admin.saved')}</Alert>}
      {save.error && <Alert>{errorMessage(t, save.error)}</Alert>}
      <Card>
        <form
          className="grid gap-5 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(draft);
          }}
        >
          {keys.map((k) =>
            typeof draft[k] === 'boolean' ? (
              <label
                key={k}
                className="flex min-h-12 items-center justify-between gap-3 rounded-2xl bg-slate-50 px-4"
              >
                <span className="font-semibold">{t(`admin.s_${k}`)}</span>
                <input
                  type="checkbox"
                  role="switch"
                  className="size-6 accent-brand-700"
                  checked={draft[k] as boolean}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.checked })}
                />
              </label>
            ) : (
              <Field key={k} label={t(`admin.s_${k}`)}>
                {(p) => (
                  <Input
                    {...p}
                    type="number"
                    inputMode="numeric"
                    value={draft[k] as number}
                    onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })}
                  />
                )}
              </Field>
            ),
          )}
          <div className="sm:col-span-2">
            <Button type="submit" loading={save.isPending}>
              {t('admin.save')}
            </Button>
          </div>
        </form>
      </Card>
      <MailSettings />
    </div>
  );
}
