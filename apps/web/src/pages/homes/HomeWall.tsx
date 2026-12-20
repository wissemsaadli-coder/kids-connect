import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { CommentItem, HomeDetail, PostItem } from '@kc/shared';
import { api } from '../../api/client';
import { Alert, Badge, Button, Card, PageLoader } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { cn } from '../../lib/cn';
import { ConfirmButton } from '../courses/CourseDetail';
import { HomeForm, type HomeFormValue } from './Homes';
import { Composer, PostCard, ReportsList, useWhen } from './parts';

type Tab = 'feed' | 'mine' | 'pending' | 'reports' | 'students' | 'settings';
interface PostPage {
  pinned: PostItem[];
  items: PostItem[];
  hasMore: boolean;
}

function PostList({
  home,
  view,
  highlight,
}: {
  home: HomeDetail;
  view: 'feed' | 'mine' | 'pending';
  highlight?: string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const key = ['homes', 'posts', home.id, view];
  const posts = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) =>
      api<PostPage>(`/homes/${home.id}/posts`, {
        query: { view, ...(pageParam ? { before: pageParam } : {}) },
      }),
    initialPageParam: '',
    getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.id : undefined),
  });
  const changed = () => void qc.invalidateQueries({ queryKey: ['homes'] });
  if (posts.isPending) return <PageLoader />;
  if (posts.isError) return <Alert>{errorMessage(t, posts.error)}</Alert>;
  const pinned = posts.data.pages[0]?.pinned ?? [];
  const items = posts.data.pages.flatMap((p) => p.items);
  if (!pinned.length && !items.length)
    return (
      <Card>
        <p className="text-center text-slate-500">{t(`home.empty_${view}`)}</p>
      </Card>
    );
  return (
    <div className="flex flex-col gap-4">
      {[...pinned, ...items].map((p) => (
        <PostCard
          key={p.id}
          post={p}
          canReact={home.canReact}
          canModerate={home.canModerate}
          highlight={p.id === highlight}
          moderation={view === 'pending'}
          onChanged={changed}
        />
      ))}
      {posts.hasNextPage && (
        <Button
          variant="secondary"
          className="self-center"
          loading={posts.isFetchingNextPage}
          onClick={() => void posts.fetchNextPage()}
        >
          {t('home.more')}
        </Button>
      )}
    </div>
  );
}

function PendingComments({ home }: { home: HomeDetail }) {
  const { t } = useTranslation();
  const when = useWhen();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['homes', 'pending-comments', home.id],
    queryFn: () =>
      api<{ items: (CommentItem & { post: string })[] }>(`/homes/${home.id}/pending-comments`),
  });
  const decide = useMutation({
    mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
      api(`/homes/comments/${id}/decision`, { method: 'POST', body: { approve } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['homes'] }),
  });
  if (!list.data?.items.length) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-extrabold">🗨️ {t('home.pending_comments')}</h2>
      {list.data.items.map((c) => (
        <div
          key={c.id}
          className="flex flex-col gap-2 rounded-3xl bg-white p-4 shadow-sm ring-1 ring-slate-100"
        >
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-bold">
              {c.author.firstName} {c.author.lastName}
            </span>
            <span className="text-slate-500">{when(c.createdAt)}</span>
            <Link
              to={`/app/homes/${home.id}?post=${c.post}`}
              className="font-semibold text-brand-700 underline"
            >
              {t('home.see_post')}
            </Link>
          </div>
          <p dir="auto" className="whitespace-pre-line">
            {c.text}
          </p>
          <div className="flex gap-2">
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
          </div>
        </div>
      ))}
    </section>
  );
}

function Students({ home }: { home: HomeDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const mute = useMutation({
    mutationFn: (v: { student: string; muted: boolean }) =>
      api(`/homes/${home.id}/mute`, { method: 'POST', body: v }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['homes', 'detail', home.id] }),
  });
  return (
    <Card>
      <p className="mb-4 text-slate-600">{t('home.mute_hint')}</p>
      <ul className="flex flex-col divide-y divide-slate-100">
        {home.students?.map((s) => (
          <li key={s.id} className="flex min-h-14 items-center gap-3 py-2">
            <span className="flex-1 font-semibold">
              {s.firstName} {s.lastName}
            </span>
            {s.muted && <Badge tone="red">🔇 {t('home.muted')}</Badge>}
            <Button
              size="sm"
              variant={s.muted ? 'primary' : 'ghost'}
              loading={mute.isPending && mute.variables?.student === s.id}
              onClick={() => mute.mutate({ student: s.id, muted: !s.muted })}
            >
              {s.muted ? t('home.unmute') : t('home.mute')}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Settings({ home }: { home: HomeDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (v: HomeFormValue) => api(`/homes/${home.id}`, { method: 'PATCH', body: v }),
    onSuccess: () => {
      setSaved(true);
      void qc.invalidateQueries({ queryKey: ['homes'] });
    },
  });
  const remove = useMutation({
    mutationFn: () => api(`/homes/${home.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['homes'] });
      void navigate('/app/homes');
    },
  });
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <HomeForm
          initial={{
            name: home.name,
            description: home.description ?? '',
            classes: home.classes.map((c) => c.id),
            commentApproval: home.commentApproval,
          }}
          submitLabel={t('common.save')}
          onSubmit={(v) => {
            setSaved(false);
            save.mutate(v);
          }}
          pending={save.isPending}
          error={save.error}
        />
        {saved && (
          <div className="mt-3">
            <Alert tone="success">{t('home.saved')}</Alert>
          </div>
        )}
      </Card>
      <Card>
        <h2 className="mb-2 font-extrabold text-rose-800">{t('home.delete_title')}</h2>
        <p className="mb-3 text-slate-600">{t('home.delete_hint')}</p>
        <ConfirmButton
          label={`🗑️ ${t('home.delete')}`}
          question={t('home.delete_confirm')}
          onConfirm={() => remove.mutate()}
          loading={remove.isPending}
        />
      </Card>
    </div>
  );
}

export default function HomeWall() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const [posted, setPosted] = useState<PostItem['status']>();
  const detail = useQuery({
    queryKey: ['homes', 'detail', id],
    queryFn: () => api<{ home: HomeDetail }>(`/homes/${id}`),
  });
  if (detail.isPending) return <PageLoader />;
  if (detail.isError) return <Alert>{errorMessage(t, detail.error)}</Alert>;
  const home = detail.data.home;

  const tabs: { id: Tab; label: string; badge?: number }[] = [
    { id: 'feed', label: `🏡 ${t('home.tab_feed')}` },
    ...(home.canPost && !home.canModerate
      ? [{ id: 'mine' as Tab, label: `🙂 ${t('home.tab_mine')}` }]
      : []),
    ...(home.canModerate
      ? [
          { id: 'pending' as Tab, label: `⏳ ${t('home.tab_pending')}`, badge: home.pending },
          { id: 'reports' as Tab, label: `🚩 ${t('home.tab_reports')}`, badge: home.openReports },
          { id: 'students' as Tab, label: `🧒 ${t('home.tab_students')}` },
        ]
      : []),
    ...(home.canManage ? [{ id: 'settings' as Tab, label: `⚙️ ${t('home.tab_settings')}` }] : []),
  ];
  const asked = params.get('tab') as Tab | null;
  const tab: Tab = tabs.some((x) => x.id === asked) ? asked! : 'feed';
  const highlight = params.get('post') ?? undefined;
  const setTab = (next: Tab) => setParams(next === 'feed' ? {} : { tab: next }, { replace: true });

  return (
    <div className="flex flex-col gap-6">
      <Link to="/app/homes" className="self-start font-semibold text-brand-700 hover:underline">
        ← {t('home.all')}
      </Link>
      <header className="flex flex-col gap-2 rounded-3xl bg-gradient-to-br from-brand-50 to-sun-300/30 p-6">
        <h1 dir="auto" className="text-3xl font-extrabold">
          🏡 {home.name}
        </h1>
        {home.description && (
          <p dir="auto" className="text-slate-700">
            {home.description}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <span>
            {t('home.by', { name: `${home.teacher.firstName} ${home.teacher.lastName}` })}
          </span>
          {home.classes.map((c) => (
            <Badge key={c.id} tone="blue">
              {c.name}
            </Badge>
          ))}
          {home.children?.map((c) => (
            <Badge key={c} tone="green">
              👧 {c}
            </Badge>
          ))}
        </div>
      </header>

      {tabs.length > 1 && (
        <div role="tablist" aria-label={t('home.title')} className="flex flex-wrap gap-2">
          {tabs.map((x) => (
            <button
              key={x.id}
              role="tab"
              type="button"
              aria-selected={tab === x.id}
              onClick={() => setTab(x.id)}
              className={cn(
                'flex min-h-11 items-center gap-2 rounded-2xl px-4 font-semibold ring-2 transition',
                tab === x.id ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white ring-slate-200',
              )}
            >
              {x.label}
              {!!x.badge && (
                <span className="rounded-full bg-rose-600 px-2 text-xs text-white">{x.badge}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {tab === 'feed' && (
        <>
          {home.muted && <Alert tone="info">🔇 {t('home.you_are_muted')}</Alert>}
          {!home.canPost && !home.canModerate && !home.muted && (
            <p className="text-slate-500">👀 {t('home.read_only')}</p>
          )}
          {home.canPost && (
            <Composer
              homeId={home.id}
              teacher={home.canModerate}
              onPosted={(status) => {
                setPosted(status);
                void qc.invalidateQueries({ queryKey: ['homes'] });
              }}
            />
          )}
          {posted === 'pending' && <Alert tone="success">⏳ {t('home.sent_for_approval')}</Alert>}
          <PostList home={home} view="feed" highlight={highlight} />
        </>
      )}
      {tab === 'mine' && <PostList home={home} view="mine" highlight={highlight} />}
      {tab === 'pending' && (
        <>
          <PostList home={home} view="pending" />
          <PendingComments home={home} />
        </>
      )}
      {tab === 'reports' && <ReportsList homeId={home.id} />}
      {tab === 'students' && <Students home={home} />}
      {tab === 'settings' && <Settings home={home} />}
    </div>
  );
}
