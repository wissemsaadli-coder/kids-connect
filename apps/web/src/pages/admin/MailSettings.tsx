import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  MAIL_PORTS,
  MAIL_SECURITY,
  mailSettingsSchema,
  type MailSecurity,
  type MailSettingsView,
} from '@kc/shared';
import { api } from '../../api/client';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  PasswordInput,
  Select,
} from '../../components/ui';
import { errorMessage } from '../../lib/errors';

interface Draft {
  enabled: boolean;
  host: string;
  port: number;
  security: MailSecurity;
  username: string;
  fromName: string;
  fromAddress: string;
}

/** Usual port for each kind of connection, picked when the admin changes it. */
const PORT_FOR: Record<MailSecurity, number> = { tls: 465, starttls: 587, none: 25 };

/** Mail server settings: used instead of the server's SMTP_URL when turned on. */
export function MailSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['admin', 'mail'],
    queryFn: () => api<{ mail: MailSettingsView }>('/admin/mail'),
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  // undefined = keep the saved password.
  const [password, setPassword] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!query.data) return;
    const m = query.data.mail;
    setDraft({
      enabled: m.enabled,
      host: m.host,
      port: m.port,
      security: m.security,
      username: m.username,
      fromName: m.fromName,
      fromAddress: m.fromAddress,
    });
  }, [query.data]);

  const body = draft && { ...draft, ...(password !== undefined ? { password } : {}) };
  const valid = !!body && mailSettingsSchema.safeParse(body).success;
  const save = useMutation({
    mutationFn: () => api<{ mail: MailSettingsView }>('/admin/mail', { method: 'PUT', body }),
    onSuccess: (r) => {
      qc.setQueryData(['admin', 'mail'], r);
      setPassword(undefined);
    },
  });
  const test = useMutation({
    mutationFn: () =>
      api<{ ok: boolean; to: string; error?: string }>('/admin/mail/test', { method: 'POST' }),
  });

  if (!query.data || !draft) return null;
  const view = query.data.mail;
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });

  return (
    <Card className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-extrabold">✉️ {t('mail.title')}</h2>
        <Badge tone={view.source === 'none' ? 'red' : 'green'}>
          {t(`mail.source_${view.source}`)}
        </Badge>
      </div>
      <p className="text-slate-600">{t('mail.hint')}</p>
      <form
        className="grid gap-5 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          test.reset();
          save.mutate();
        }}
      >
        <label className="flex min-h-12 items-center justify-between gap-3 rounded-2xl bg-slate-50 px-4 sm:col-span-2">
          <span className="font-semibold">{t('mail.enabled')}</span>
          <input
            type="checkbox"
            role="switch"
            className="size-6 accent-brand-700"
            checked={draft.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
          />
        </label>
        <Field label={t('mail.host')} hint={t('mail.host_hint')}>
          {(p) => (
            <Input
              {...p}
              dir="ltr"
              autoComplete="off"
              placeholder="smtp.example.com"
              value={draft.host}
              onChange={(e) => set({ host: e.target.value.trim() })}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('mail.security')}>
            {(p) => (
              <Select
                {...p}
                value={draft.security}
                onChange={(e) => {
                  const security = e.target.value as MailSecurity;
                  set({ security, port: PORT_FOR[security] });
                }}
              >
                {MAIL_SECURITY.map((s) => (
                  <option key={s} value={s}>
                    {t(`mail.sec_${s}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('mail.port')}>
            {(p) => (
              <Select
                {...p}
                value={draft.port}
                onChange={(e) => set({ port: Number(e.target.value) })}
              >
                {MAIL_PORTS.map((port) => (
                  <option key={port} value={port}>
                    {port}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label={t('mail.username')}>
          {(p) => (
            <Input
              {...p}
              dir="ltr"
              autoComplete="off"
              value={draft.username}
              onChange={(e) => set({ username: e.target.value })}
            />
          )}
        </Field>
        <Field
          label={t('mail.password')}
          hint={view.hasPassword ? t('mail.password_saved') : t('mail.password_hint')}
        >
          {(p) => (
            <PasswordInput
              {...p}
              dir="ltr"
              autoComplete="new-password"
              placeholder={view.hasPassword ? '••••••••' : ''}
              value={password ?? ''}
              onChange={(e) => setPassword(e.target.value || undefined)}
            />
          )}
        </Field>
        <Field label={t('mail.from_name')}>
          {(p) => (
            <Input
              {...p}
              value={draft.fromName}
              onChange={(e) => set({ fromName: e.target.value })}
            />
          )}
        </Field>
        <Field label={t('mail.from_address')}>
          {(p) => (
            <Input
              {...p}
              type="email"
              dir="ltr"
              placeholder="no-reply@example.com"
              value={draft.fromAddress}
              onChange={(e) => set({ fromAddress: e.target.value })}
            />
          )}
        </Field>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" disabled={!valid} loading={save.isPending}>
            {t('admin.save')}
          </Button>
          {view.hasPassword && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setPassword('')}
              disabled={password === ''}
            >
              {t('mail.remove_password')}
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            loading={test.isPending}
            disabled={!view.host}
            onClick={() => test.mutate()}
          >
            📨 {t('mail.test')}
          </Button>
        </div>
      </form>
      {save.isSuccess && <Alert tone="success">{t('admin.saved')}</Alert>}
      {save.error && <Alert>{errorMessage(t, save.error)}</Alert>}
      {test.error && <Alert>{errorMessage(t, test.error)}</Alert>}
      {test.data &&
        (test.data.ok ? (
          <Alert tone="success">{t('mail.test_ok', { to: test.data.to })}</Alert>
        ) : (
          <Alert>
            {t('mail.test_failed')}{' '}
            <span dir="ltr" className="font-mono text-sm">
              {test.data.error}
            </span>
          </Alert>
        ))}
    </Card>
  );
}
