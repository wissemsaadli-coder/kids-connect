import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { mediaSrc } from '../../api/client';
import type { AssignmentMediaInfo } from '../../api/types';
import { Alert, Button } from '../../components/ui';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';

export type Uploader = (file: Blob, name: string) => Promise<AssignmentMediaInfo>;

/** Shows a question or answer file: picture, sound, video or a PDF link. */
export function MediaView({ media, alt = '' }: { media?: AssignmentMediaInfo; alt?: string }) {
  const { t } = useTranslation();
  if (!media) return null;
  const src = mediaSrc(media.url);
  if (media.kind === 'image')
    return (
      <img
        src={src}
        alt={alt}
        loading="lazy"
        className="max-h-[60vh] w-full rounded-2xl bg-slate-100 object-contain"
      />
    );
  if (media.kind === 'audio')
    return <audio src={src} controls preload="metadata" className="w-full" />;
  if (media.kind === 'video')
    return (
      <video
        src={src}
        controls
        preload="metadata"
        playsInline
        className="w-full rounded-2xl bg-black"
      />
    );
  return (
    <a
      href={src}
      className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-brand-50 px-4 font-bold text-brand-900 underline"
    >
      📄 <bdi>{media.name ?? t('asg.file')}</bdi>
    </a>
  );
}

const COLORS = ['#0f172a', '#e11d48', '#2563eb', '#16a34a', '#f59e0b'];

/** A canvas for drawing or handwriting, saved as a PNG. Works with a finger, pen or mouse. */
export function DrawingPad({
  disabled,
  current,
  upload,
  onSaved,
}: {
  disabled?: boolean;
  current?: AssignmentMediaInfo;
  upload: Uploader;
  onSaved: (m: AssignmentMediaInfo) => void;
}) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [color, setColor] = useState(COLORS[0]!);
  const [eraser, setEraser] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A saved drawing is shown as a picture; "draw again" opens a fresh canvas.
  const [editing, setEditing] = useState(!current);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
  }, [editing]);

  const point = (e: PointerEvent<HTMLCanvasElement>) => {
    const c = canvas.current!;
    const r = c.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * c.width,
      y: ((e.clientY - r.top) / r.height) * c.height,
    };
  };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const ctx = canvas.current!.getContext('2d')!;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = canvas.current!.getContext('2d')!;
    const p = point(e);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = eraser ? '#fff' : color;
    ctx.lineWidth = eraser ? 28 : 5;
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    setDirty(true);
  };
  const up = () => {
    drawing.current = false;
  };
  const clear = () => {
    const c = canvas.current!;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    setDirty(true);
  };
  const save = () => {
    setBusy(true);
    setError(null);
    canvas.current!.toBlob(async (blob) => {
      try {
        if (!blob) throw new Error('empty');
        onSaved(await upload(blob, 'drawing.png'));
        setDirty(false);
        setEditing(false);
      } catch (err) {
        setError(errorMessage(t, err));
      } finally {
        setBusy(false);
      }
    }, 'image/png');
  };

  if (disabled)
    return current ? <MediaView media={current} alt={t('asg.type.drawing')} /> : <p>—</p>;
  if (!editing && current)
    return (
      <div className="flex flex-col gap-3">
        <MediaView media={current} alt={t('asg.type.drawing')} />
        <div>
          <Button variant="secondary" onClick={() => setEditing(true)}>
            ✏️ {t('asg.draw_again')}
          </Button>
        </div>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={t('asg.color')}
            aria-pressed={!eraser && color === c}
            onClick={() => {
              setColor(c);
              setEraser(false);
            }}
            className={cn(
              'size-10 rounded-full ring-2 ring-offset-2',
              !eraser && color === c ? 'ring-brand-700' : 'ring-transparent',
            )}
            style={{ background: c }}
          />
        ))}
        <Button
          size="sm"
          variant={eraser ? 'primary' : 'secondary'}
          aria-pressed={eraser}
          onClick={() => setEraser((v) => !v)}
        >
          🧽 {t('asg.eraser')}
        </Button>
        <Button size="sm" variant="ghost" onClick={clear}>
          🗑️ {t('asg.clear')}
        </Button>
      </div>
      <canvas
        ref={canvas}
        width={800}
        height={500}
        aria-label={t('asg.type.drawing')}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        className="aspect-[8/5] w-full touch-none rounded-2xl bg-white ring-2 ring-slate-200"
      />
      {error && <Alert>{error}</Alert>}
      <div>
        <Button onClick={save} loading={busy} disabled={!dirty}>
          💾 {t('asg.save_drawing')}
        </Button>
      </div>
    </div>
  );
}

/** Records the student's voice in the browser; a file can be picked instead. */
export function Recorder({
  disabled,
  current,
  upload,
  onSaved,
}: {
  disabled?: boolean;
  current?: AssignmentMediaInfo;
  upload: Uploader;
  onSaved: (m: AssignmentMediaInfo) => void;
}) {
  const { t } = useTranslation();
  const rec = useRef<MediaRecorder | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supported = typeof window !== 'undefined' && 'MediaRecorder' in window;

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);
  useEffect(() => () => rec.current?.stream.getTracks().forEach((tr) => tr.stop()), []);

  const send = async (blob: Blob, name: string) => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await upload(blob, name));
    } catch (err) {
      setError(errorMessage(t, err));
    } finally {
      setBusy(false);
    }
  };
  const start = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const type = r.mimeType || 'audio/webm';
        void send(new Blob(chunks, { type }), type.includes('mp4') ? 'voice.m4a' : 'voice.webm');
      };
      rec.current = r;
      r.start();
      setSeconds(0);
      setRecording(true);
    } catch {
      setError(t('asg.mic_denied'));
    }
  };
  const stop = () => {
    rec.current?.stop();
    setRecording(false);
  };
  // Recordings longer than 5 minutes are cut, to stay under the size limit.
  useEffect(() => {
    if (recording && seconds >= 300) stop();
  }, [recording, seconds]);

  return (
    <div className="flex flex-col gap-3">
      {current && <MediaView media={current} />}
      {!disabled && (
        <div className="flex flex-wrap items-center gap-3">
          {supported &&
            (recording ? (
              <Button variant="danger" onClick={stop}>
                ⏹️ {t('asg.stop')} ({Math.floor(seconds / 60)}:
                {String(seconds % 60).padStart(2, '0')})
              </Button>
            ) : (
              <Button onClick={() => void start()} loading={busy}>
                🎙️ {current ? t('asg.record_again') : t('asg.record')}
              </Button>
            ))}
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-2xl px-3 font-semibold text-brand-700 hover:bg-brand-50">
            📁 {t('asg.pick_audio')}
            <input
              type="file"
              accept="audio/*"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void send(f, f.name);
              }}
            />
          </label>
        </div>
      )}
      {recording && (
        <p role="status" className="font-bold text-rose-700">
          🔴 {t('asg.recording')}
        </p>
      )}
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

/** A photo of paper work or a PDF. */
export function FileAnswer({
  disabled,
  current,
  upload,
  onSaved,
}: {
  disabled?: boolean;
  current?: AssignmentMediaInfo;
  upload: Uploader;
  onSaved: (m: AssignmentMediaInfo) => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-3">
      {current && <MediaView media={current} />}
      {!disabled && (
        <label
          className={cn(
            'inline-flex min-h-12 w-fit cursor-pointer items-center gap-2 rounded-2xl bg-white px-4 font-bold text-brand-700 ring-2 ring-brand-100 hover:ring-brand-500',
            busy && 'opacity-60',
          )}
        >
          📷 {current ? t('asg.replace_file') : t('asg.add_file')}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            capture="environment"
            className="sr-only"
            disabled={busy}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              setBusy(true);
              setError(null);
              try {
                onSaved(await upload(f, f.name));
              } catch (err) {
                setError(errorMessage(t, err));
              } finally {
                setBusy(false);
              }
            }}
          />
        </label>
      )}
      {!disabled && <p className="text-sm text-slate-500">{t('asg.file_hint')}</p>}
      {error && <Alert>{error}</Alert>}
    </div>
  );
}
