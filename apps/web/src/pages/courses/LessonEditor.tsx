import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { MAX_BLOCKS_PER_LESSON, MEDIA_MAX_BYTES, saveLessonSchema, youtubeId } from '@kc/shared';
import { api } from '../../api/client';
import type { BlockView, LessonView, MediaInfo } from '../../api/types';
import { Alert, Badge, Button, Card, Input, PageLoader } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { ConfirmButton } from './CourseDetail';
import { Block } from './parts';

/** Editor state: a YouTube block keeps what the teacher typed until it is saved. */
type Draft = { key: number } & (
  | { type: 'heading' | 'text'; text: string }
  | { type: 'image'; media: MediaInfo; caption: string }
  | { type: 'video'; media: MediaInfo }
  | { type: 'file'; media: MediaInfo; label: string }
  | { type: 'youtube'; input: string }
  | { type: 'link'; url: string; label: string }
);

let nextKey = 1;
function toDraft(b: BlockView): Draft {
  const key = nextKey++;
  switch (b.type) {
    case 'heading':
    case 'text':
      return { key, type: b.type, text: b.text };
    case 'image':
      return { key, type: 'image', media: b.media, caption: b.caption ?? '' };
    case 'video':
      return { key, type: 'video', media: b.media };
    case 'file':
      return { key, type: 'file', media: b.media, label: b.label ?? '' };
    case 'youtube':
      return { key, type: 'youtube', input: `https://youtu.be/${b.videoId}` };
    case 'link':
      return { key, type: 'link', url: b.url, label: b.label ?? '' };
  }
}

function toBody(d: Draft) {
  switch (d.type) {
    case 'heading':
    case 'text':
      return { type: d.type, text: d.text };
    case 'image':
      return { type: d.type, media: d.media.id, caption: d.caption || undefined };
    case 'video':
      return { type: d.type, media: d.media.id };
    case 'file':
      return { type: d.type, media: d.media.id, label: d.label || undefined };
    case 'youtube':
      return { type: d.type, videoId: d.input };
    case 'link':
      return { type: d.type, url: d.url, label: d.label || undefined };
  }
}

/** True for a full https:// address. Links are not previewed while typing. */
function isHttps(url: string) {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** What the reader will see, or nothing while the block is still incomplete. */
function preview(d: Draft): BlockView | null {
  if (d.type === 'youtube') {
    const id = youtubeId(d.input);
    return id ? { type: 'youtube', videoId: id } : null;
  }
  return null;
}

const textArea =
  'w-full rounded-2xl border-2 border-slate-200 p-3 text-lg outline-none focus:border-brand-500';

function BlockFields({ d, onChange }: { d: Draft; onChange: (d: Draft) => void }) {
  const { t } = useTranslation();
  switch (d.type) {
    case 'heading':
      return (
        <Input
          aria-label={t('courses.block_heading')}
          value={d.text}
          maxLength={200}
          onChange={(e) => onChange({ ...d, text: e.target.value })}
          dir="auto"
          className="text-xl font-black"
        />
      );
    case 'text':
      return (
        <textarea
          aria-label={t('courses.block_text')}
          value={d.text}
          maxLength={10_000}
          rows={Math.min(14, Math.max(3, d.text.split('\n').length + 1))}
          onChange={(e) => onChange({ ...d, text: e.target.value })}
          dir="auto"
          className={textArea}
        />
      );
    case 'image':
      return (
        <div className="flex flex-col gap-2">
          <Block b={{ type: 'image', media: d.media, caption: d.caption }} />
          <Input
            aria-label={t('courses.caption')}
            placeholder={t('courses.caption')}
            value={d.caption}
            maxLength={200}
            onChange={(e) => onChange({ ...d, caption: e.target.value })}
          />
        </div>
      );
    case 'video':
      return <Block b={{ type: 'video', media: d.media }} />;
    case 'file':
      return (
        <div className="flex flex-col gap-2">
          <Block b={{ type: 'file', media: d.media, label: d.label }} />
          <Input
            aria-label={t('courses.file_label')}
            placeholder={t('courses.file_label')}
            value={d.label}
            maxLength={120}
            onChange={(e) => onChange({ ...d, label: e.target.value })}
          />
        </div>
      );
    case 'youtube': {
      const p = preview(d);
      return (
        <div className="flex flex-col gap-2">
          <Input
            aria-label={t('courses.youtube_link')}
            placeholder="https://www.youtube.com/watch?v=…"
            value={d.input}
            dir="ltr"
            onChange={(e) => onChange({ ...d, input: e.target.value })}
          />
          {p ? (
            <Block b={p} />
          ) : (
            d.input && <p className="text-sm text-rose-700">{t('courses.youtube_invalid')}</p>
          )}
        </div>
      );
    }
    case 'link':
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          <Input
            aria-label={t('courses.link_url')}
            placeholder="https://…"
            value={d.url}
            dir="ltr"
            maxLength={500}
            onChange={(e) => onChange({ ...d, url: e.target.value })}
          />
          <Input
            aria-label={t('courses.link_label')}
            placeholder={t('courses.link_label')}
            value={d.label}
            maxLength={120}
            onChange={(e) => onChange({ ...d, label: e.target.value })}
          />
          {d.url && !isHttps(d.url) && (
            <p className="text-sm text-rose-700 sm:col-span-2">{t('courses.link_invalid')}</p>
          )}
        </div>
      );
  }
}

const ICON: Record<Draft['type'], string> = {
  heading: '🔠',
  text: '📝',
  image: '🖼️',
  video: '🎬',
  youtube: '▶️',
  file: '📄',
  link: '🔗',
};

export default function LessonEditor() {
  const { id, lessonId } = useParams();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [blocks, setBlocks] = useState<Draft[]>([]);
  const [dirty, setDirty] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['courses', 'lesson', id, lessonId],
    queryFn: () =>
      api<{ lesson: LessonView; course: { id: string; title: string } }>(
        `/courses/${id}/lessons/${lessonId}`,
      ),
  });
  useEffect(() => {
    if (q.data && !dirty) {
      setTitle(q.data.lesson.title);
      setBlocks(q.data.lesson.blocks.map(toDraft));
    }
    // Only when the lesson (re)loads; local edits must not be overwritten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);

  const change = (next: Draft[]) => {
    setBlocks(next);
    setDirty(true);
  };
  const add = (d: Draft) => change([...blocks, d]);

  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api<{ media: MediaInfo }>(`/courses/${id}/media`, { method: 'POST', body: form });
    },
    onSuccess: ({ media }) => {
      const key = nextKey++;
      if (media.kind === 'image') add({ key, type: 'image', media, caption: '' });
      else if (media.kind === 'video') add({ key, type: 'video', media });
      else add({ key, type: 'file', media, label: '' });
    },
    onError: (err) => setUploadError(errorMessage(t, err)),
  });

  const body = { title: title.trim(), blocks: blocks.map(toBody) };
  const valid = saveLessonSchema.safeParse(body).success;
  const save = useMutation({
    mutationFn: () => api(`/courses/${id}/lessons/${lessonId}`, { method: 'PUT', body }),
    onSuccess: () => {
      setDirty(false);
      void qc.invalidateQueries({ queryKey: ['courses'] });
    },
  });
  const del = useMutation({
    mutationFn: () => api(`/courses/${id}/lessons/${lessonId}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['courses'] });
      navigate(`/app/courses/${id}`);
    },
  });

  if (q.isPending) return <PageLoader />;
  if (q.error || !q.data) return <Alert>{errorMessage(t, q.error)}</Alert>;
  const full = blocks.length >= MAX_BLOCKS_PER_LESSON;
  const maxMb = (k: keyof typeof MEDIA_MAX_BYTES) => MEDIA_MAX_BYTES[k] / 1024 / 1024;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-28">
      <div className="flex flex-col gap-2">
        <Link to={`/app/courses/${id}`} className="font-bold text-brand-700 hover:underline">
          ← {q.data.course.title}
        </Link>
        <h1 className="text-2xl font-black">{t('courses.edit_lesson')}</h1>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="font-semibold">{t('courses.lesson_title')}</span>
        <Input
          value={title}
          maxLength={120}
          onChange={(e) => {
            setTitle(e.target.value);
            setDirty(true);
          }}
          dir="auto"
          className="text-xl font-bold"
        />
      </label>

      {blocks.length === 0 && (
        <Card className="text-center text-slate-600">{t('courses.no_blocks')}</Card>
      )}
      <ol className="flex flex-col gap-3">
        {blocks.map((d, i) => (
          <li key={d.key}>
            <Card className="flex flex-col gap-3 p-4 sm:p-5">
              <div className="flex items-center gap-2">
                <span className="text-xl" aria-hidden>
                  {ICON[d.type]}
                </span>
                <span className="flex-1 font-bold text-slate-600">
                  {t(`courses.block_${d.type}`)}
                </span>
                <button
                  type="button"
                  aria-label={t('courses.move_up')}
                  disabled={i === 0}
                  onClick={() => {
                    const next = [...blocks];
                    [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                    change(next);
                  }}
                  className="grid size-10 place-items-center rounded-xl bg-slate-100 font-bold disabled:opacity-30"
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={t('courses.move_down')}
                  disabled={i === blocks.length - 1}
                  onClick={() => {
                    const next = [...blocks];
                    [next[i + 1], next[i]] = [next[i]!, next[i + 1]!];
                    change(next);
                  }}
                  className="grid size-10 place-items-center rounded-xl bg-slate-100 font-bold disabled:opacity-30"
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label={t('courses.remove_block')}
                  onClick={() => change(blocks.filter((b) => b.key !== d.key))}
                  className="grid size-10 place-items-center rounded-xl bg-rose-50 font-bold text-rose-700"
                >
                  ✕
                </button>
              </div>
              <BlockFields
                d={d}
                onChange={(next) => change(blocks.map((b) => (b.key === d.key ? next : b)))}
              />
            </Card>
          </li>
        ))}
      </ol>

      <Card className="flex flex-col gap-3">
        <p className="font-bold">{t('courses.add_block')}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={full}
            onClick={() => add({ key: nextKey++, type: 'heading', text: '' })}
          >
            {ICON.heading} {t('courses.block_heading')}
          </Button>
          <Button
            variant="secondary"
            disabled={full}
            onClick={() => add({ key: nextKey++, type: 'text', text: '' })}
          >
            {ICON.text} {t('courses.block_text')}
          </Button>
          <Button
            variant="secondary"
            disabled={full}
            loading={upload.isPending}
            onClick={() => {
              setUploadError(null);
              fileInput.current?.click();
            }}
          >
            📎 {t('courses.block_upload')}
          </Button>
          <Button
            variant="secondary"
            disabled={full}
            onClick={() => add({ key: nextKey++, type: 'youtube', input: '' })}
          >
            {ICON.youtube} {t('courses.block_youtube')}
          </Button>
          <Button
            variant="secondary"
            disabled={full}
            onClick={() => add({ key: nextKey++, type: 'link', url: '', label: '' })}
          >
            {ICON.link} {t('courses.block_link')}
          </Button>
        </div>
        <input
          ref={fileInput}
          type="file"
          hidden
          aria-label={t('courses.block_upload')}
          accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,application/pdf"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) upload.mutate(f);
          }}
        />
        <p className="text-sm text-slate-500">
          {t('courses.upload_hint', {
            image: maxMb('image'),
            video: maxMb('video'),
            file: maxMb('file'),
          })}
        </p>
        {uploadError && <Alert>{uploadError}</Alert>}
      </Card>

      <div className="flex justify-end">
        <ConfirmButton
          label={`🗑️ ${t('courses.delete_lesson')}`}
          question={t('courses.delete_lesson_confirm')}
          loading={del.isPending}
          onConfirm={() => del.mutate()}
        />
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 p-3 backdrop-blur lg:ps-72">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2">
          {save.error && (
            <span className="w-full">
              <Alert>{errorMessage(t, save.error)}</Alert>
            </span>
          )}
          {dirty ? (
            <Badge tone="amber">{t('courses.unsaved')}</Badge>
          ) : (
            save.isSuccess && <Badge tone="green">{t('courses.saved')}</Badge>
          )}
          <span className="flex-1" />
          <Link
            to={`/app/courses/${id}/lessons/${lessonId}`}
            className="inline-flex min-h-11 items-center rounded-2xl px-4 font-bold text-brand-700 hover:bg-brand-100"
          >
            👀 {t('courses.preview')}
          </Link>
          <Button
            size="lg"
            disabled={!valid || !dirty}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            💾 {t('admin.save')}
          </Button>
        </div>
      </div>
    </div>
  );
}
