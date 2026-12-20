import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  COMMENT_TEXT_MAX,
  POST_MEDIA_MAX,
  POST_TEXT_MAX,
  REACTION_EMOJI,
  REACTION_TYPES,
  REPORT_REASONS,
  type CommentItem,
  type HomeMediaItem,
  type HomePerson,
  type PostItem,
  type ReactionType,
  type ReportItem,
  type ReportReason,
} from '@kc/shared';
import { api, mediaSrc } from '../../api/client';
import { Alert, Badge, Button, Card, Select } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { cn } from '../../lib/cn';
import { ConfirmButton } from '../courses/CourseDetail';

const textareaClass =
  'w-full rounded-2xl border-2 border-slate-200 bg-white p-3 text-base outline-none focus:border-brand-500';

export function useWhen() {
  const { i18n } = useTranslation();
  const locale = i18n.language === 'ar' ? 'ar-TN' : i18n.language;
  return (iso: string) =>
    new Date(iso).toLocaleString(locale, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
}

function Author({ p }: { p: HomePerson }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="font-bold">
        {p.firstName} {p.lastName}
      </span>
      {p.role !== 'student' && <Badge tone="blue">{t(`home.role_${p.role}`)}</Badge>}
    </span>
  );
}

/** Report a post or comment, with a reason. */
function ReportButton({ type, id }: { type: 'post' | 'comment'; id: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason>('unkind');
  const send = useMutation({
    mutationFn: () =>
      api('/homes/reports', { method: 'POST', body: { targetType: type, target: id, reason } }),
  });
  if (send.isSuccess)
    return <span className="text-sm font-semibold text-emerald-700">✓ {t('home.reported')}</span>;
  if (!open)
    return (
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        🚩 {t('home.report')}
      </Button>
    );
  return (
    <span className="flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50 p-2 text-sm">
      <Select
        aria-label={t('home.report_reason')}
        value={reason}
        onChange={(e) => setReason(e.target.value as ReportReason)}
        className="min-h-10 py-1"
      >
        {REPORT_REASONS.map((r) => (
          <option key={r} value={r}>
            {t(`home.reason_${r}`)}
          </option>
        ))}
      </Select>
      <Button size="sm" loading={send.isPending} onClick={() => send.mutate()}>
        {t('home.report_send')}
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
        {t('common.cancel')}
      </Button>
    </span>
  );
}

function Comments({
  post,
  canWrite,
  canModerate,
  onChanged,
}: {
  post: PostItem;
  canWrite: boolean;
  canModerate: boolean;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const when = useWhen();
  const qc = useQueryClient();
  const key = ['homes', 'comments', post.id];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api<{ items: CommentItem[] }>(`/homes/posts/${post.id}/comments`),
  });
  const [text, setText] = useState('');
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    onChanged();
  };
  const add = useMutation({
    mutationFn: () =>
      api(`/homes/posts/${post.id}/comments`, { method: 'POST', body: { text: text.trim() } }),
    onSuccess: () => {
      setText('');
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/homes/comments/${id}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      api(`/homes/comments/${id}/decision`, { method: 'POST', body: { approve } }),
    onSuccess: refresh,
  });

  return (
    <div className="flex flex-col gap-3 border-t border-slate-100 pt-3">
      {list.data?.items.map((c) => (
        <div key={c.id} className="flex flex-col gap-1 rounded-2xl bg-slate-50 p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Author p={c.author} />
            <span className="text-slate-500">{when(c.createdAt)}</span>
            {c.status === 'pending' && <Badge tone="amber">⏳ {t('home.comment_waiting')}</Badge>}
          </div>
          <p dir="auto" className="whitespace-pre-line text-slate-800">
            {c.text}
          </p>
          <div className="flex flex-wrap items-center gap-1 self-end">
            {canModerate && c.status === 'pending' && (
              <>
                <Button size="sm" onClick={() => decide.mutate({ id: c.id, approve: true })}>
                  ✓ {t('home.approve')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => decide.mutate({ id: c.id, approve: false })}
                >
                  ✕ {t('home.reject')}
                </Button>
              </>
            )}
            {(c.mine || canModerate) && (
              <ConfirmButton
                label={`🗑️ ${t('common.delete')}`}
                question={t('home.delete_comment_confirm')}
                onConfirm={() => remove.mutate(c.id)}
                loading={remove.isPending && remove.variables === c.id}
              />
            )}
            {!c.mine && !canModerate && <ReportButton type="comment" id={c.id} />}
          </div>
        </div>
      ))}
      {canWrite && (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) add.mutate();
          }}
        >
          <textarea
            aria-label={t('home.comment_label')}
            rows={1}
            value={text}
            maxLength={COMMENT_TEXT_MAX}
            placeholder={t('home.comment_placeholder')}
            onChange={(e) => setText(e.target.value)}
            className={textareaClass}
          />
          <Button type="submit" size="sm" disabled={!text.trim()} loading={add.isPending}>
            {t('home.comment_send')}
          </Button>
        </form>
      )}
      {add.error && <Alert>{errorMessage(t, add.error)}</Alert>}
    </div>
  );
}

function MediaGrid({ media }: { media: HomeMediaItem[] }) {
  if (!media.length) return null;
  return (
    <div className={cn('grid gap-2', media.length > 1 && 'grid-cols-2')}>
      {media.map((m) =>
        m.kind === 'image' ? (
          <img
            key={m.id}
            src={mediaSrc(m.url)}
            alt=""
            loading="lazy"
            className="max-h-[60vh] w-full rounded-2xl bg-slate-100 object-contain"
          />
        ) : (
          <video
            key={m.id}
            src={mediaSrc(m.url)}
            controls
            preload="metadata"
            playsInline
            className="w-full rounded-2xl bg-black"
          />
        ),
      )}
    </div>
  );
}

export function PostCard({
  post,
  canReact,
  canModerate,
  highlight,
  onChanged,
  moderation,
}: {
  post: PostItem;
  canReact: boolean;
  canModerate: boolean;
  highlight?: boolean;
  onChanged: () => void;
  /** Approve and refuse buttons, in the approval queue. */
  moderation?: boolean;
}) {
  const { t } = useTranslation();
  const when = useWhen();
  const ref = useRef<HTMLElement>(null);
  const [showComments, setShowComments] = useState(!!highlight);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView?.({ block: 'center' });
  }, [highlight]);
  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: onChanged,
  });
  const react = (type: ReactionType) =>
    act.mutate(() =>
      post.myReaction === type
        ? api(`/homes/posts/${post.id}/reaction`, { method: 'DELETE' })
        : api(`/homes/posts/${post.id}/reaction`, { method: 'PUT', body: { type } }),
    );
  const decide = (approve: boolean) =>
    act.mutate(() =>
      api(`/homes/posts/${post.id}/decision`, {
        method: 'POST',
        body: { approve, ...(reason.trim() ? { reason: reason.trim() } : {}) },
      }),
    );
  const published = post.status === 'approved';
  const shown = REACTION_TYPES.filter((r) => canReact || post.reactions[r] > 0);

  return (
    <article
      ref={ref}
      className={cn(
        'flex flex-col gap-3 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-100',
        highlight && 'ring-2 ring-brand-500',
        post.pinned && 'ring-2 ring-sun-300',
      )}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Author p={post.author} />
        <span className="text-slate-500">{when(post.createdAt)}</span>
        {post.pinned && <Badge tone="amber">📌 {t('home.pinned')}</Badge>}
        {post.status === 'pending' && <Badge tone="amber">⏳ {t('home.waiting')}</Badge>}
        {post.status === 'rejected' && <Badge tone="red">✕ {t('home.refused')}</Badge>}
      </div>
      {post.rejectReason && (
        <p className="rounded-2xl bg-rose-50 p-3 text-sm text-rose-800">
          {t('home.refused_reason', { reason: post.rejectReason })}
        </p>
      )}
      {post.text && (
        <p dir="auto" className="whitespace-pre-line text-lg text-slate-800">
          {post.text}
        </p>
      )}
      <MediaGrid media={post.media} />

      {published && shown.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('home.reactions')}>
          {shown.map((r) => {
            const mine = post.myReaction === r;
            const label = `${t(`home.react_${r}`)}: ${post.reactions[r]}`;
            return canReact ? (
              <button
                key={r}
                type="button"
                aria-pressed={mine}
                aria-label={label}
                disabled={act.isPending}
                onClick={() => react(r)}
                className={cn(
                  'flex min-h-11 items-center gap-1 rounded-full px-3 text-lg ring-2 transition',
                  mine ? 'bg-brand-50 ring-brand-500' : 'ring-slate-200 hover:ring-brand-100',
                )}
              >
                <span aria-hidden>{REACTION_EMOJI[r]}</span>
                {post.reactions[r] > 0 && (
                  <span className="text-sm font-bold text-slate-700">{post.reactions[r]}</span>
                )}
              </button>
            ) : (
              <span
                key={r}
                aria-label={label}
                className="flex items-center gap-1 rounded-full bg-slate-50 px-3 py-1"
              >
                <span aria-hidden>{REACTION_EMOJI[r]}</span>
                <span className="text-sm font-bold text-slate-700">{post.reactions[r]}</span>
              </span>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1">
        {published && (
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showComments}
            onClick={() => setShowComments((s) => !s)}
          >
            💬 {t('home.comments_n', { count: post.commentCount })}
          </Button>
        )}
        <span className="flex-1" />
        {canModerate && published && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              act.mutate(() =>
                api(`/homes/posts/${post.id}/pin`, {
                  method: 'POST',
                  body: { pinned: !post.pinned },
                }),
              )
            }
          >
            📌 {post.pinned ? t('home.unpin') : t('home.pin')}
          </Button>
        )}
        {(post.mine || canModerate) && !moderation && (
          <ConfirmButton
            label={`🗑️ ${t('common.delete')}`}
            question={t('home.delete_post_confirm')}
            onConfirm={() => act.mutate(() => api(`/homes/posts/${post.id}`, { method: 'DELETE' }))}
            loading={act.isPending}
          />
        )}
        {published && !post.mine && !canModerate && <ReportButton type="post" id={post.id} />}
      </div>

      {moderation && (
        <div className="flex flex-col gap-2 rounded-2xl bg-slate-50 p-3">
          {refusing ? (
            <>
              <label className="flex flex-col gap-1 text-sm font-semibold text-slate-700">
                {t('home.refuse_reason')}
                <input
                  value={reason}
                  maxLength={200}
                  onChange={(e) => setReason(e.target.value)}
                  className={textareaClass}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" loading={act.isPending} onClick={() => decide(false)}>
                  ✕ {t('home.reject')}
                </Button>
                <Button variant="ghost" onClick={() => setRefusing(false)}>
                  {t('common.cancel')}
                </Button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button loading={act.isPending} onClick={() => decide(true)}>
                ✓ {t('home.approve')}
              </Button>
              <Button variant="secondary" onClick={() => setRefusing(true)}>
                ✕ {t('home.reject')}
              </Button>
            </div>
          )}
        </div>
      )}
      {act.error && <Alert>{errorMessage(t, act.error)}</Alert>}
      {published && showComments && (
        <Comments post={post} canWrite={canReact} canModerate={canModerate} onChanged={onChanged} />
      )}
    </article>
  );
}

/** Writing a post: text plus up to four photos or short videos. */
export function Composer({
  homeId,
  teacher,
  onPosted,
}: {
  homeId: string;
  teacher: boolean;
  onPosted: (status: PostItem['status']) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [media, setMedia] = useState<HomeMediaItem[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api<{ media: HomeMediaItem }>(`/homes/${homeId}/media`, {
        method: 'POST',
        body: form,
      });
    },
    onSuccess: (r) => setMedia((m) => [...m, r.media]),
  });
  const post = useMutation({
    mutationFn: () =>
      api<{ post: PostItem }>(`/homes/${homeId}/posts`, {
        method: 'POST',
        body: { text: text.trim(), media: media.map((m) => m.id) },
      }),
    onSuccess: (r) => {
      setText('');
      setMedia([]);
      onPosted(r.post.status);
    },
  });
  const ready = (text.trim().length > 0 || media.length > 0) && !upload.isPending;

  return (
    <Card>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) post.mutate();
        }}
      >
        <label htmlFor="home-composer" className="text-lg font-extrabold">
          ✏️ {t('home.write')}
        </label>
        <textarea
          id="home-composer"
          rows={3}
          value={text}
          maxLength={POST_TEXT_MAX}
          placeholder={t('home.write_placeholder')}
          onChange={(e) => setText(e.target.value)}
          className={textareaClass}
        />
        {media.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {media.map((m) => (
              <div key={m.id} className="relative">
                {m.kind === 'image' ? (
                  <img
                    src={mediaSrc(m.url)}
                    alt=""
                    className="size-20 rounded-2xl bg-slate-100 object-cover"
                  />
                ) : (
                  <span className="flex size-20 items-center justify-center rounded-2xl bg-slate-800 text-3xl">
                    🎬
                  </span>
                )}
                <button
                  type="button"
                  aria-label={t('home.remove_file')}
                  onClick={() => setMedia((all) => all.filter((x) => x.id !== m.id))}
                  className="absolute -end-2 -top-2 flex size-8 items-center justify-center rounded-full bg-white shadow ring-1 ring-slate-200"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
        {!teacher && <p className="text-sm text-slate-500">ℹ️ {t('home.student_hint')}</p>}
        {upload.error && <Alert>{errorMessage(t, upload.error)}</Alert>}
        {post.error && <Alert>{errorMessage(t, post.error)}</Alert>}
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload.mutate(f);
              e.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={media.length >= POST_MEDIA_MAX}
            loading={upload.isPending}
            onClick={() => fileRef.current?.click()}
          >
            📷 {t('home.add_photo')}
          </Button>
          <span className="flex-1" />
          <Button type="submit" disabled={!ready} loading={post.isPending}>
            {teacher ? t('home.publish') : t('home.send_for_approval')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Open reports for a moderator: one Home, or all the ones they look after. */
export function ReportsList({ homeId, showHome }: { homeId?: string; showHome?: boolean }) {
  const { t } = useTranslation();
  const when = useWhen();
  const qc = useQueryClient();
  const reports = useQuery({
    queryKey: ['homes', 'reports'],
    queryFn: () => api<{ items: ReportItem[] }>('/homes/reports/open'),
  });
  const resolve = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'remove' | 'dismiss' }) =>
      api(`/homes/reports/${id}/resolve`, { method: 'POST', body: { action } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['homes'] }),
  });
  const items = (reports.data?.items ?? []).filter((r) => !homeId || r.home.id === homeId);
  if (showHome && items.length === 0) return null;

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-extrabold">🚩 {t('home.reports_title')}</h2>
      {reports.isSuccess && items.length === 0 && (
        <Card>
          <p className="text-center text-slate-500">{t('home.no_reports')}</p>
        </Card>
      )}
      {items.map((r) => (
        <div
          key={r.id}
          className="flex flex-col gap-2 rounded-3xl bg-white p-5 shadow-sm ring-2 ring-rose-100"
        >
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone="red">{t(`home.reason_${r.reason}`)}</Badge>
            <span className="text-slate-500">
              {t(r.targetType === 'post' ? 'home.reported_post' : 'home.reported_comment')} ·{' '}
              {when(r.createdAt)}
            </span>
            {showHome && (
              <Link
                to={`/app/homes/${r.home.id}`}
                className="font-semibold text-brand-700 underline"
              >
                {r.home.name}
              </Link>
            )}
          </div>
          <Author p={r.author} />
          <p dir="auto" className="whitespace-pre-line rounded-2xl bg-slate-50 p-3 text-slate-800">
            {r.excerpt || '📷'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              size="sm"
              loading={resolve.isPending && resolve.variables?.id === r.id}
              onClick={() => resolve.mutate({ id: r.id, action: 'remove' })}
            >
              🗑️ {t('home.report_remove')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => resolve.mutate({ id: r.id, action: 'dismiss' })}
            >
              {t('home.report_keep')}
            </Button>
          </div>
        </div>
      ))}
      {resolve.error && <Alert>{errorMessage(t, resolve.error)}</Alert>}
    </section>
  );
}
