import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import QRCode from 'qrcode';
import { api } from '../api/client';
import type { TwoFactorStatus, User } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  PageLoader,
  PasswordInput,
} from '../components/ui';
import { errorMessage } from '../lib/errors';

const statusKey = ['auth', '2fa'];

function CodeInput({
  value,
  onChange,
  label,
  recovery,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
  recovery?: boolean;
}) {
  return (
    <Field label={label}>
      {(p) => (
        <Input
          {...p}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          inputMode={recovery ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={12}
          dir="ltr"
          className="max-w-60 font-mono text-xl tracking-widest"
        />
      )}
    </Field>
  );
}

/** Shown once, right after the codes are made. */
function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { t } = useTranslation();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');
  return (
    <Card className="flex flex-col gap-4">
      <h2 className="text-xl font-black">{t('security.codes_title')}</h2>
      <p className="text-slate-700">{t('security.codes_help')}</p>
      <ul
        dir="ltr"
        className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-50 p-4 font-mono text-lg sm:grid-cols-3"
        aria-label={t('security.codes_title')}
      >
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <Button
          variant="secondary"
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => setCopied(true));
          }}
        >
          {copied ? t('security.copied') : t('security.copy')}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = 'kids-connect-recovery-codes.txt';
            a.click();
            URL.revokeObjectURL(url);
          }}
        >
          {t('security.download')}
        </Button>
      </div>
      <label className="flex min-h-11 items-center gap-3 font-semibold">
        <input
          type="checkbox"
          className="size-6 accent-brand-700"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
        />
        {t('security.codes_saved')}
      </label>
      <Button className="self-start" disabled={!saved} onClick={onDone}>
        {t('security.done')}
      </Button>
    </Card>
  );
}

function Setup({ onCodes }: { onCodes: (codes: string[]) => void }) {
  const { t } = useTranslation();
  const { setSession } = useAuth();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [qr, setQr] = useState<string>();
  const start = useMutation({
    mutationFn: () => api<{ secret: string; uri: string }>('/auth/2fa/setup', { method: 'POST' }),
  });
  useEffect(() => {
    if (!start.data) return;
    let live = true;
    QRCode.toDataURL(start.data.uri, { margin: 1, width: 220 })
      .then((d) => {
        if (live) setQr(d);
      })
      // Without a picture, the key below can still be typed into the app.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [start.data]);
  const enable = useMutation({
    mutationFn: () =>
      api<{ accessToken: string; user: User; recoveryCodes: string[] }>('/auth/2fa/enable', {
        method: 'POST',
        body: { code },
      }),
    onSuccess: (r) => {
      onCodes(r.recoveryCodes);
      setSession({ accessToken: r.accessToken, user: r.user });
      void qc.invalidateQueries({ queryKey: statusKey });
    },
  });

  if (!start.data) {
    return (
      <Card className="flex flex-col gap-4">
        <h2 className="text-xl font-black">{t('security.setup_title')}</h2>
        <ol className="list-decimal ps-6 text-slate-700">
          <li>{t('security.step_app')}</li>
          <li>{t('security.step_scan')}</li>
          <li>{t('security.step_code')}</li>
        </ol>
        {start.error && <Alert>{errorMessage(t, start.error)}</Alert>}
        <Button className="self-start" loading={start.isPending} onClick={() => start.mutate()}>
          {t('security.start')}
        </Button>
      </Card>
    );
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    enable.mutate();
  };
  return (
    <Card className="flex flex-col gap-5">
      <h2 className="text-xl font-black">{t('security.scan_title')}</h2>
      <div className="flex flex-col items-start gap-5 sm:flex-row">
        {qr ? (
          <img
            src={qr}
            width={220}
            height={220}
            alt={t('security.qr_alt')}
            className="rounded-2xl ring-1 ring-slate-200"
          />
        ) : (
          <div className="size-[220px] rounded-2xl bg-slate-100" />
        )}
        <div className="flex flex-col gap-2">
          <p className="text-slate-700">{t('security.manual')}</p>
          <p
            dir="ltr"
            className="font-mono text-lg font-bold break-all"
            data-testid="two-factor-secret"
          >
            {start.data.secret.match(/.{1,4}/g)?.join(' ')}
          </p>
        </div>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-4">
        {enable.error && <Alert>{errorMessage(t, enable.error)}</Alert>}
        <CodeInput label={t('security.code')} value={code} onChange={setCode} />
        <Button type="submit" className="self-start" loading={enable.isPending}>
          {t('security.turn_on')}
        </Button>
      </form>
    </Card>
  );
}

function Manage({ status, onCodes }: { status: TwoFactorStatus; onCodes: (c: string[]) => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const { user, setUser } = useAuth();
  const [code, setCode] = useState('');
  const [offCode, setOffCode] = useState('');
  const [password, setPassword] = useState('');
  const regen = useMutation({
    mutationFn: () =>
      api<{ recoveryCodes: string[] }>('/auth/2fa/recovery-codes', {
        method: 'POST',
        body: { code },
      }),
    onSuccess: (r) => {
      setCode('');
      onCodes(r.recoveryCodes);
      void qc.invalidateQueries({ queryKey: statusKey });
    },
  });
  const off = useMutation({
    mutationFn: () =>
      api<{ twoFactor: TwoFactorStatus }>('/auth/2fa/disable', {
        method: 'POST',
        body: { password, code: offCode },
      }),
    onSuccess: (r) => {
      qc.setQueryData(statusKey, r);
      if (user) setUser({ ...user, twoFactorEnabled: false });
    },
  });
  return (
    <>
      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-xl font-black">{t('security.title')}</h2>
          <Badge tone="green">{t('security.on')}</Badge>
        </div>
        {status.enabledAt && (
          <p className="text-slate-700">
            {t('security.on_since', {
              date: new Date(status.enabledAt).toLocaleDateString(i18n.language),
            })}
          </p>
        )}
        <p className="text-slate-700">
          {t('security.codes_left', { count: status.recoveryCodesLeft ?? 0 })}
        </p>
      </Card>
      <Card>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            regen.mutate();
          }}
        >
          <h2 className="text-xl font-black">{t('security.new_codes_title')}</h2>
          <p className="text-slate-700">{t('security.new_codes_help')}</p>
          {regen.error && <Alert>{errorMessage(t, regen.error)}</Alert>}
          <CodeInput label={t('security.code')} value={code} onChange={setCode} />
          <Button
            type="submit"
            variant="secondary"
            className="self-start"
            loading={regen.isPending}
          >
            {t('security.new_codes')}
          </Button>
        </form>
      </Card>
      {status.required ? (
        <Alert tone="info">{t('security.required_keep')}</Alert>
      ) : (
        <Card>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              off.mutate();
            }}
          >
            <h2 className="text-xl font-black">{t('security.off_title')}</h2>
            {off.error && <Alert>{errorMessage(t, off.error)}</Alert>}
            <Field label={t('auth.password')}>
              {(p) => (
                <PasswordInput
                  {...p}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  dir="ltr"
                />
              )}
            </Field>
            <CodeInput label={t('security.code')} value={offCode} onChange={setOffCode} />
            <Button type="submit" variant="danger" className="self-start" loading={off.isPending}>
              {t('security.turn_off')}
            </Button>
          </form>
        </Card>
      )}
    </>
  );
}

export default function Security() {
  const { t } = useTranslation();
  const [codes, setCodes] = useState<string[] | null>(null);
  const q = useQuery({
    queryKey: statusKey,
    queryFn: () => api<{ twoFactor: TwoFactorStatus }>('/auth/2fa'),
  });
  if (q.isLoading || !q.data) return <PageLoader />;
  const status = q.data.twoFactor;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="text-3xl font-black">{t('security.page_title')}</h1>
      <p className="text-slate-700">{t('security.intro')}</p>
      {status.required && !status.enabled && (
        <Alert tone="info">{t('security.required_setup')}</Alert>
      )}
      {codes ? (
        <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
      ) : status.enabled ? (
        <Manage status={status} onCodes={setCodes} />
      ) : (
        <Setup onCodes={setCodes} />
      )}
    </div>
  );
}
