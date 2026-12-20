import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { BADGES, type ClassRewardRow, type RewardStat, type RewardSummary } from '@kc/shared';
import { api } from '../../api/client';
import type { ChildSummary, ClassSummary, Page } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Card, PageLoader, Select } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { cn } from '../../lib/cn';

const ICON = Object.fromEntries(BADGES.map((b) => [b.code, b.icon]));

/** Level, points and every badge (earned ones in colour, the rest with what is left to do). */
export function RewardCard({ r, highlight }: { r: RewardSummary; highlight?: string }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'ar' ? 'ar-TN' : i18n.language;
  const earned = new Map(r.badges.map((b) => [b.code, b.earnedAt]));
  const values: Record<RewardStat, number> = { ...r.stats, points: r.points };
  const span = r.nextLevelAt - r.levelStart;
  const pct = Math.round(((r.points - r.levelStart) / span) * 100);
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3 rounded-3xl bg-gradient-to-br from-sun-300/60 to-brand-100 p-6">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <p className="text-2xl font-extrabold">{t('rew.level', { level: r.level })}</p>
          <p className="text-lg font-bold text-slate-700">
            ✨ {t('rew.points', { count: r.points })}
          </p>
        </div>
        <div
          role="progressbar"
          aria-label={t('rew.next_level')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="h-5 overflow-hidden rounded-full bg-white/70"
        >
          <div
            className="h-full rounded-full bg-brand-700 transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="text-sm text-slate-700">
          {t('rew.to_next', { count: r.nextLevelAt - r.points, level: r.level + 1 })}
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-extrabold">
          🏅 {t('rew.badges_n', { count: r.badges.length, total: BADGES.length })}
        </h2>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {BADGES.map((b) => {
            const at = earned.get(b.code);
            const have = Math.min(values[b.stat], b.goal);
            return (
              <li
                key={b.code}
                className={cn(
                  'flex flex-col items-center gap-1 rounded-3xl p-4 text-center ring-2',
                  at ? 'bg-white ring-sun-300' : 'bg-slate-50 ring-slate-100',
                  highlight === b.code && 'ring-brand-500',
                )}
              >
                <span className={cn('text-5xl', !at && 'opacity-30 grayscale')} aria-hidden>
                  {b.icon}
                </span>
                <span className="font-extrabold">{t(`rew.b.${b.code}`)}</span>
                <span className="text-sm text-slate-600">{t(`rew.how.${b.code}`)}</span>
                {at ? (
                  <span className="text-xs font-semibold text-emerald-700">
                    ✓ {new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}
                  </span>
                ) : (
                  <span dir="ltr" className="text-xs font-semibold text-slate-500">
                    {have} / {b.goal}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-100">
        <h2 className="mb-2 font-extrabold">{t('rew.how_title')}</h2>
        <ul className="grid gap-1 text-slate-700 sm:grid-cols-2">
          <li>📖 {t('rew.earn_lesson')}</li>
          <li>✏️ {t('rew.earn_work')}</li>
          <li>⭐ {t('rew.earn_good')}</li>
          <li>💯 {t('rew.earn_perfect')}</li>
          <li>🎨 {t('rew.earn_post')}</li>
        </ul>
      </section>
    </div>
  );
}

function StudentRewards({ path, highlight }: { path: string; highlight?: string }) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['rewards', path],
    queryFn: () => api<{ rewards: RewardSummary }>(`/rewards${path}`),
  });
  if (q.isPending) return <PageLoader />;
  if (q.isError) return <Alert>{errorMessage(t, q.error)}</Alert>;
  return <RewardCard r={q.data.rewards} highlight={highlight} />;
}

function ParentRewards({
  child,
  setChild,
  highlight,
}: {
  child: string;
  setChild: (c: string) => void;
  highlight?: string;
}) {
  const { t } = useTranslation();
  const kids = useQuery({
    queryKey: ['children'],
    queryFn: () => api<{ items: ChildSummary[] }>('/children'),
  });
  if (kids.isPending) return <PageLoader />;
  if (kids.isError) return <Alert>{errorMessage(t, kids.error)}</Alert>;
  const list = kids.data.items;
  if (!list.length)
    return (
      <Card>
        <p className="text-center text-slate-500">{t('rew.no_children')}</p>
      </Card>
    );
  const current = list.some((k) => k.id === child) ? child : list[0]!.id;
  return (
    <div className="flex flex-col gap-4">
      {list.length > 1 && (
        <div role="tablist" aria-label={t('nav.children')} className="flex flex-wrap gap-2">
          {list.map((k) => (
            <button
              key={k.id}
              type="button"
              role="tab"
              aria-selected={k.id === current}
              onClick={() => setChild(k.id)}
              className={cn(
                'min-h-11 rounded-2xl px-4 font-semibold ring-2',
                k.id === current
                  ? 'bg-brand-700 text-white ring-brand-700'
                  : 'bg-white ring-slate-200',
              )}
            >
              👧 {k.firstName}
            </button>
          ))}
        </div>
      )}
      <StudentRewards path={`/students/${current}`} highlight={highlight} />
    </div>
  );
}

function ClassBoard({ classId, setClass }: { classId: string; setClass: (c: string) => void }) {
  const { t } = useTranslation();
  const classes = useQuery({
    queryKey: ['classes', 'list', false],
    queryFn: () => api<Page<ClassSummary>>('/classes', { query: { archived: false, limit: 100 } }),
  });
  const list = classes.data?.items ?? [];
  const current = list.some((c) => c.id === classId) ? classId : (list[0]?.id ?? '');
  const board = useQuery({
    queryKey: ['rewards', 'class', current],
    queryFn: () => api<{ items: ClassRewardRow[] }>(`/rewards/classes/${current}`),
    enabled: !!current,
  });
  if (classes.isPending) return <PageLoader />;
  if (!list.length)
    return (
      <Card>
        <p className="text-center text-slate-500">{t('ann.no_classes')}</p>
      </Card>
    );
  return (
    <div className="flex flex-col gap-4">
      <label className="flex max-w-sm flex-col gap-1 font-semibold text-slate-700">
        {t('rew.class')}
        <Select value={current} onChange={(e) => setClass(e.target.value)}>
          {list.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </label>
      <p className="text-sm text-slate-500">🔒 {t('rew.private_hint')}</p>
      {board.isPending ? (
        <PageLoader />
      ) : board.isError ? (
        <Alert>{errorMessage(t, board.error)}</Alert>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-start">
            <thead className="bg-slate-50 text-sm text-slate-600">
              <tr>
                <th className="p-3 text-start">{t('rew.student')}</th>
                <th className="p-3 text-start">{t('rew.level_col')}</th>
                <th className="p-3 text-start">{t('rew.points_col')}</th>
                <th className="p-3 text-start">{t('rew.badges_col')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {board.data.items.map((row) => (
                <tr key={row.student.id}>
                  <td className="p-3 font-semibold">
                    {row.student.firstName} {row.student.lastName}
                  </td>
                  <td className="p-3">{row.level}</td>
                  <td className="p-3">{row.points}</td>
                  <td className="p-3 text-xl">
                    {row.badges.length ? (
                      row.badges.map((b) => (
                        <span key={b} title={t(`rew.b.${b}`)} aria-label={t(`rew.b.${b}`)}>
                          {ICON[b]}
                        </span>
                      ))
                    ) : (
                      <span className="text-sm text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

export default function Rewards() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const highlight = params.get('badge') ?? undefined;
  const role = user?.role;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-extrabold">🏅 {t('rew.title')}</h1>
      <p className="text-slate-600">
        {t(`rew.intro_${role === 'student' || role === 'parent' ? role : 'staff'}`)}
      </p>
      {role === 'student' ? (
        <StudentRewards path="/me" highlight={highlight} />
      ) : role === 'parent' ? (
        <ParentRewards
          child={params.get('child') ?? ''}
          setChild={(c) => setParams({ child: c }, { replace: true })}
          highlight={highlight}
        />
      ) : (
        <ClassBoard
          classId={params.get('class') ?? ''}
          setClass={(c) => setParams({ class: c }, { replace: true })}
        />
      )}
    </div>
  );
}
