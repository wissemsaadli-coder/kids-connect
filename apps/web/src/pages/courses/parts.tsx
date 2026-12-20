import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { mediaSrc } from '../../api/client';
import type { BlockView, CourseProgress, CourseSummary } from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { Badge, Card } from '../../components/ui';
import { isolate } from '../../lib/bidi';
import { cn } from '../../lib/cn';

export function percent(p?: CourseProgress) {
  return p && p.total ? Math.round((p.done / p.total) * 100) : 0;
}

export function ProgressBar({ progress, big }: { progress?: CourseProgress; big?: boolean }) {
  const { t } = useTranslation();
  const value = percent(progress);
  return (
    <div className="flex items-center gap-3">
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-label={t('courses.progress')}
        className={cn('flex-1 overflow-hidden rounded-full bg-slate-100', big ? 'h-4' : 'h-2.5')}
      >
        <div
          className={cn(
            'h-full rounded-full transition-all',
            value === 100 ? 'bg-emerald-500' : 'bg-brand-500',
          )}
          style={{ width: `${value}%` }}
        />
      </div>
      <span className={cn('font-black tabular-nums', big ? 'text-lg' : 'text-sm')}>{value}%</span>
    </div>
  );
}

export function StatusBadge({ c }: { c: Pick<CourseSummary, 'status' | 'publishAt' | 'live'> }) {
  const { t, i18n } = useTranslation();
  if (c.status === 'draft') return <Badge tone="slate">{t('courses.draft')}</Badge>;
  if (!c.live && c.publishAt)
    return (
      <Badge tone="amber">
        {t('courses.scheduled_for', {
          date: new Date(c.publishAt).toLocaleString(i18n.language, {
            dateStyle: 'medium',
            timeStyle: 'short',
          }),
        })}
      </Badge>
    );
  return <Badge tone="green">{t('courses.published')}</Badge>;
}

export function CourseCard({
  c,
  to,
  showStatus,
}: {
  c: CourseSummary;
  to: string;
  showStatus?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  return (
    <Link to={to} className="block rounded-3xl">
      <Card className="flex h-full flex-col gap-2 transition hover:ring-brand-500">
        {c.coverUrl && (
          <img
            src={mediaSrc(c.coverUrl)}
            alt=""
            loading="lazy"
            className="-mx-1 -mt-1 aspect-[3/1] w-[calc(100%+0.5rem)] rounded-2xl object-cover"
          />
        )}
        <div className="flex items-start justify-between gap-2">
          <p dir="auto" className="text-xl font-black">
            {c.title}
          </p>
          {showStatus && <StatusBadge c={c} />}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="blue">{labels.subject(c.subject)}</Badge>
          <span className="text-sm font-bold text-brand-700">{labels.grade(c.grade)}</span>
        </div>
        {c.description && (
          <p dir="auto" className="line-clamp-2 text-slate-600">
            {c.description}
          </p>
        )}
        <p className="mt-auto pt-2 text-sm text-slate-500">
          {c.teacher &&
            !showStatus &&
            `${t('classes.teacher_name', { name: isolate(`${c.teacher.firstName} ${c.teacher.lastName}`) })} · `}
          {t('courses.lesson_count', { count: c.lessonCount })}
        </p>
        {c.progress && <ProgressBar progress={c.progress} />}
      </Card>
    </Link>
  );
}

function fileSize(bytes: number) {
  return bytes > 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} kB`;
}

/** Renders lesson content. Text is shown as plain text (never as HTML). */
export function Block({ b }: { b: BlockView }) {
  const { t } = useTranslation();
  switch (b.type) {
    case 'heading':
      return (
        <h2 dir="auto" className="text-2xl font-black text-brand-900">
          {b.text}
        </h2>
      );
    case 'text':
      return (
        <p dir="auto" className="text-lg leading-relaxed whitespace-pre-wrap">
          {b.text}
        </p>
      );
    case 'image':
      return (
        <figure className="flex flex-col gap-2">
          <img
            src={mediaSrc(b.media.url)}
            alt={b.caption ?? ''}
            loading="lazy"
            className="max-h-[70vh] w-full rounded-3xl bg-slate-100 object-contain"
          />
          {b.caption && (
            <figcaption dir="auto" className="text-center text-slate-600">
              {b.caption}
            </figcaption>
          )}
        </figure>
      );
    case 'video':
      return (
        <video
          src={mediaSrc(b.media.url)}
          controls
          preload="metadata"
          playsInline
          className="w-full rounded-3xl bg-black"
        />
      );
    case 'youtube':
      return (
        <div className="aspect-video w-full overflow-hidden rounded-3xl bg-black">
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(b.videoId)}?rel=0`}
            title={t('courses.block_youtube')}
            className="size-full"
            allow="encrypted-media; picture-in-picture; fullscreen"
            sandbox="allow-scripts allow-same-origin allow-presentation"
            referrerPolicy="strict-origin-when-cross-origin"
            loading="lazy"
          />
        </div>
      );
    case 'file':
      return (
        <a
          href={mediaSrc(b.media.url)}
          download
          className="flex min-h-14 items-center gap-3 rounded-2xl bg-sun-300/40 p-4 font-bold ring-2 ring-sun-300 hover:bg-sun-300/60"
        >
          <span className="text-2xl" aria-hidden>
            📄
          </span>
          <span dir="auto" className="flex-1">
            {b.label || b.media.name || t('courses.block_file')}
          </span>
          <span className="text-sm font-normal text-slate-600" dir="ltr">
            PDF · {fileSize(b.media.size)}
          </span>
        </a>
      );
    case 'link': {
      // Only https links are ever rendered, even if bad data reached the page.
      const href = /^https:\/\//i.test(b.url) ? b.url : undefined;
      if (!href) return null;
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="flex min-h-14 items-center gap-3 rounded-2xl bg-brand-100/60 p-4 font-bold text-brand-900 ring-2 ring-brand-100 hover:bg-brand-100"
        >
          <span className="text-2xl" aria-hidden>
            🔗
          </span>
          <span dir="auto" className="flex-1">
            {b.label || b.url}
          </span>
          <span className="text-sm font-normal" dir="ltr">
            {new URL(href).hostname}
          </span>
        </a>
      );
    }
  }
}
