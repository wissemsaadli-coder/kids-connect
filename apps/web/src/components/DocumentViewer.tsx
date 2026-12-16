import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiBlob } from '../api/client';
import type { TeacherDocument } from '../api/types';
import { errorMessage } from '../lib/errors';
import { Alert, Button } from './ui';

interface Preview {
  url: string;
  doc: TeacherDocument;
}

/**
 * Opens a private document fetched with the session token. Images are shown
 * in a dialog; PDFs are saved to the device, since the site's security policy
 * does not allow embedding them.
 */
export function useDocumentViewer() {
  const { t } = useTranslation();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => (preview ? URL.revokeObjectURL(preview.url) : undefined), [preview]);

  const open = useCallback(
    async (path: string, doc: TeacherDocument) => {
      setError(null);
      setLoadingId(doc.id);
      try {
        const blob = await apiBlob(path);
        const url = URL.createObjectURL(blob);
        if (doc.mimeType.startsWith('image/')) {
          setPreview({ url, doc });
        } else {
          const a = document.createElement('a');
          a.href = url;
          a.download = doc.originalName ?? `${doc.type}.pdf`;
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
        }
      } catch (err) {
        setError(errorMessage(t, err));
      } finally {
        setLoadingId(null);
      }
    },
    [t],
  );

  const viewer = (
    <>
      {error && <Alert>{error}</Alert>}
      {preview && <ImageDialog preview={preview} onClose={() => setPreview(null)} />}
    </>
  );
  return { open, loadingId, viewer };
}

function ImageDialog({ preview, onClose }: { preview: Preview; onClose: () => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal?.();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={t(`docs.${preview.doc.type}`)}
      className="m-auto max-h-[90dvh] w-[min(56rem,95vw)] rounded-3xl p-0 backdrop:bg-slate-900/60"
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 p-4">
        <p className="font-black">{t(`docs.${preview.doc.type}`)}</p>
        <Button variant="ghost" onClick={() => ref.current?.close()}>
          {t('common.close')}
        </Button>
      </div>
      <img
        src={preview.url}
        alt={t(`docs.${preview.doc.type}`)}
        className="mx-auto max-h-[75dvh] w-auto object-contain p-4"
      />
    </dialog>
  );
}

export function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
