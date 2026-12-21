import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, mediaSrc } from '../api/client';
import { cn } from '../lib/cn';
import { errorMessage } from '../lib/errors';
import { Alert, Button } from './ui';

const MAX_BYTES = 5 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Picks, uploads and removes a profile photo (round) or a cover (wide).
 * The server re-encodes the picture, so the preview is what everyone sees.
 */
export function PictureUpload<T>({
  kind,
  url,
  endpoint,
  label,
  onChange,
}: {
  kind: 'avatar' | 'cover' | 'logo';
  url: string | undefined;
  endpoint: string;
  label: string;
  onChange: (result: T | undefined) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upload = async (file: File) => {
    setError(null);
    if (!TYPES.includes(file.type)) return setError(t('errors.FILE_INVALID'));
    if (file.size > MAX_BYTES) return setError(t('pictures.too_big'));
    const form = new FormData();
    form.append('file', file);
    setBusy(true);
    try {
      onChange(await api<T>(endpoint, { method: 'PUT', body: form }));
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const remove = async () => {
    setError(null);
    setBusy(true);
    try {
      onChange(await api<T | undefined>(endpoint, { method: 'DELETE' }));
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        className={cn(
          'overflow-hidden bg-slate-100',
          kind === 'avatar'
            ? 'size-28 rounded-full'
            : kind === 'logo'
              ? 'size-28 rounded-2xl bg-white ring-1 ring-slate-200'
              : 'aspect-[3/1] w-full rounded-3xl',
        )}
      >
        {url ? (
          <img
            src={mediaSrc(url)}
            alt={label}
            className={cn('size-full', kind === 'logo' ? 'object-contain' : 'object-cover')}
          />
        ) : (
          <span className="grid size-full place-items-center text-4xl" aria-hidden="true">
            {kind === 'avatar' ? '🙂' : kind === 'logo' ? '🏫' : '🖼️'}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label
          htmlFor={id}
          className="inline-flex min-h-11 cursor-pointer items-center rounded-2xl bg-white px-4 font-bold text-brand-700 ring-2 ring-brand-100 hover:ring-brand-500 focus-within:ring-brand-500"
        >
          {busy ? t('common.loading') : url ? t('pictures.change') : t('pictures.add')}
          <input
            ref={input}
            id={id}
            type="file"
            accept={TYPES.join(',')}
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
            }}
          />
        </label>
        {url && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void remove()}>
            {t('pictures.remove')}
          </Button>
        )}
      </div>
      <p className="text-sm text-slate-500">{t('pictures.help')}</p>
      {error && <Alert>{error}</Alert>}
    </div>
  );
}
