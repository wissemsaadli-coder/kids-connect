import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthContext';
import { api } from '../api/client';
import { Card } from '../components/ui';

function Tile({
  icon,
  title,
  color,
  children,
}: {
  icon: string;
  title: string;
  color: string;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Card className="flex flex-col gap-3">
      <span
        aria-hidden="true"
        className={`flex size-14 items-center justify-center rounded-2xl text-3xl ${color}`}
      >
        {icon}
      </span>
      <h2 className="text-xl font-black">{title}</h2>
      {children ?? (
        <p className="text-slate-500">
          <span className="me-2 inline-flex rounded-full bg-slate-100 px-2 text-sm font-bold">
            {t('dash.coming_soon')}
          </span>
          {t('dash.coming_soon_text')}
        </p>
      )}
    </Card>
  );
}

function LinkTile({
  icon,
  title,
  color,
  text,
  to,
  cta,
}: {
  icon: string;
  title: string;
  color: string;
  text: string;
  to: string;
  cta: string;
}) {
  return (
    <Tile icon={icon} title={title} color={color}>
      <p className="text-slate-600">{text}</p>
      <Link
        to={to}
        className="mt-auto inline-flex min-h-11 w-fit items-center rounded-2xl bg-brand-700 px-4 font-bold text-white"
      >
        {cta}
      </Link>
    </Tile>
  );
}

function AdminStats() {
  const { t } = useTranslation();
  const stats = useQuery({
    queryKey: ['admin', 'stats'],
    queryFn: () =>
      api<{ usersByRole: Record<string, number>; pendingTeachers: number }>('/admin/stats'),
  });
  const roles = ['admin', 'director', 'teacher', 'parent', 'student'] as const;
  return (
    <>
      <Card className="sm:col-span-2">
        <h2 className="mb-4 text-xl font-black">{t('dash.users_by_role')}</h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {roles.map((r) => (
            <div key={r} className="rounded-2xl bg-slate-50 p-4">
              <dt className="text-sm text-slate-500">{t(`dash.role_${r}`)}</dt>
              <dd className="text-3xl font-black text-brand-900">
                {stats.data?.usersByRole[r] ?? 0}
              </dd>
            </div>
          ))}
        </dl>
      </Card>
      <PendingTile count={stats.data?.pendingTeachers} />
    </>
  );
}

function PendingTile({ count }: { count: number | undefined }) {
  const { t } = useTranslation();
  return (
    <Tile icon="⏳" title={t('dash.pending_teachers')} color="bg-amber-100">
      <p className="text-4xl font-black text-amber-700">{count ?? '…'}</p>
      <Link
        to="/app/teachers"
        className="inline-flex min-h-11 w-fit items-center rounded-2xl bg-brand-700 px-4 font-bold text-white"
      >
        {t('dash.review_now')}
      </Link>
    </Tile>
  );
}

function DirectorPending() {
  const q = useQuery({
    queryKey: ['teachers', 'pending', 'count'],
    queryFn: () => api<{ total: number }>('/teachers', { query: { status: 'pending', limit: 1 } }),
  });
  return <PendingTile count={q.data?.total} />;
}

export default function Dashboard() {
  const { t } = useTranslation();
  const { user } = useAuth();
  if (!user) return null;

  return (
    <div className="flex flex-col gap-6">
      <header>
        <p className="font-bold text-brand-700">{t(`dash.role_${user.role}`)}</p>
        <h1 className="text-3xl font-black text-slate-900 sm:text-4xl">
          {t('dash.hello', { name: `\u2068${user.firstName}\u2069` })}
        </h1>
      </header>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {user.role === 'admin' && <AdminStats />}
        {user.role === 'director' && (
          <>
            <DirectorPending />
            <LinkTile
              icon="📈"
              title={t('school.title')}
              color="bg-emerald-100"
              text={t('dash.director_school_text')}
              to="/app/school"
              cta={t('dash.open')}
            />
            <LinkTile
              icon="📣"
              title={t('ann.new_school')}
              color="bg-sun-300"
              text={t('ann.school_help')}
              to="/app/announcements"
              cta={t('dash.open')}
            />
          </>
        )}
        {user.role === 'teacher' && (
          <>
            <LinkTile
              icon="🧑‍🏫"
              title={t('dash.teacher_classes')}
              color="bg-brand-100"
              text={t('dash.teacher_classes_text')}
              to="/app/classes"
              cta={t('dash.open')}
            />
            <LinkTile
              icon="📚"
              title={t('dash.teacher_courses')}
              color="bg-sun-300"
              text={t('dash.teacher_courses_text')}
              to="/app/courses"
              cta={t('dash.open')}
            />
            <LinkTile
              icon="📝"
              title={t('dash.teacher_assignments')}
              color="bg-rose-100"
              text={t('dash.teacher_assignments_text')}
              to="/app/assignments"
              cta={t('dash.open')}
            />
          </>
        )}
        {user.role === 'parent' && (
          <>
            <LinkTile
              icon="👧"
              title={t('dash.parent_children')}
              color="bg-rose-100"
              text={t('dash.parent_children_text')}
              to="/app/children"
              cta={t('dash.open')}
            />
            <LinkTile
              icon="📊"
              title={t('dash.parent_grades')}
              color="bg-emerald-100"
              text={t('dash.parent_grades_text')}
              to="/app/children"
              cta={t('dash.open')}
            />
          </>
        )}
        {user.role === 'student' && (
          <>
            <LinkTile
              icon="🏫"
              title={t('classes.my_classes')}
              color="bg-emerald-100"
              text={t('dash.student_classes_text')}
              to="/app/classes"
              cta={t('dash.open')}
            />
            <LinkTile
              icon="📖"
              title={t('dash.student_courses')}
              color="bg-brand-100"
              text={t('dash.student_courses_text')}
              to="/app/courses"
              cta={t('dash.open')}
            />
            <LinkTile
              icon="✏️"
              title={t('dash.student_tasks')}
              color="bg-sun-300"
              text={t('dash.student_tasks_text')}
              to="/app/assignments"
              cta={t('dash.open')}
            />
          </>
        )}
      </div>
    </div>
  );
}
