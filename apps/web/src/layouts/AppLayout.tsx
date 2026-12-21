import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { Role } from '@kc/shared';
import { useAuth } from '../auth/AuthContext';
import { isPendingTeacher } from '../auth/guards';
import { TWO_FACTOR_PATH, useTwoFactorGate } from '../auth/twoFactor';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { Logo } from '../components/Logo';
import { api } from '../api/client';
import { useNotificationStream, useUnreadCount } from '../api/notifications';
import { useMessageUnread } from '../api/messages';
import { cn } from '../lib/cn';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  roles?: Role[];
}

const NAV: NavItem[] = [
  { to: '/app', label: 'nav.dashboard', icon: '🏠' },
  {
    to: '/app/classes',
    label: 'nav.classes',
    icon: '🧑‍🏫',
    roles: ['teacher', 'director', 'admin', 'student'],
  },
  {
    to: '/app/courses',
    label: 'nav.courses',
    icon: '📚',
    roles: ['teacher', 'director', 'admin', 'student'],
  },
  {
    to: '/app/assignments',
    label: 'nav.assignments',
    icon: '🧩',
    roles: ['teacher', 'director', 'admin', 'student'],
  },
  {
    to: '/app/gradebook',
    label: 'nav.gradebook',
    icon: '📊',
    roles: ['teacher', 'director', 'admin', 'student'],
  },
  { to: '/app/homes', label: 'nav.homes', icon: '🏡' },
  { to: '/app/rewards', label: 'nav.rewards', icon: '🏅' },
  { to: '/app/progress/me', label: 'nav.progress', icon: '📈', roles: ['student'] },
  { to: '/app/announcements', label: 'nav.announcements', icon: '📣' },
  { to: '/app/messages', label: 'nav.messages', icon: '💬', roles: ['parent', 'teacher'] },
  { to: '/app/discover', label: 'nav.discover', icon: '🔎', roles: ['student'] },
  { to: '/app/children', label: 'nav.children', icon: '👧', roles: ['parent'] },
  { to: '/app/schools', label: 'nav.schools', icon: '🏫', roles: ['admin'] },
  { to: '/app/school', label: 'nav.school', icon: '📈', roles: ['director'] },
  { to: '/app/teachers', label: 'nav.teachers', icon: '📋', roles: ['admin', 'director'] },
  { to: '/app/directors', label: 'nav.directors', icon: '🗂️', roles: ['admin'] },
  { to: '/app/users', label: 'nav.users', icon: '👥', roles: ['admin'] },
  { to: '/app/content', label: 'nav.content', icon: '🧹', roles: ['admin'] },
  { to: '/app/subjects', label: 'nav.subjects', icon: '📘', roles: ['admin'] },
  { to: '/app/audit', label: 'nav.audit', icon: '🧾', roles: ['admin'] },
  { to: '/app/settings', label: 'nav.settings', icon: '⚙️', roles: ['admin'] },
  { to: '/app/application', label: 'nav.application', icon: '📄', roles: ['teacher', 'director'] },
  { to: '/app/profile', label: 'nav.profile', icon: '🙂' },
  {
    to: TWO_FACTOR_PATH,
    label: 'nav.security',
    icon: '🔐',
    roles: ['admin', 'director', 'teacher', 'parent'],
  },
];

export function AppLayout() {
  const { t } = useTranslation();
  const { user, logout, setUser } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const pending = user ? isPendingTeacher(user) : false;
  const { needsSetup } = useTwoFactorGate(user);
  const items = NAV.filter((n) => {
    if (!user) return false;
    // Until two-step sign-in is on, admins and directors only see that page.
    if (needsSetup) return n.to === TWO_FACTOR_PATH;
    // Pending teachers see only their application and profile; others never see the application.
    if (n.to === '/app/application') return pending;
    if (pending) return n.to === '/app/profile';
    return !n.roles || n.roles.includes(user.role);
  });

  const live = !!user && !pending && !needsSetup;
  useNotificationStream(live);
  const unread = useUnreadCount(live).data ?? 0;
  const talks = live && (user.role === 'parent' || user.role === 'teacher');
  const unreadMessages = useMessageUnread(!!talks).data ?? 0;
  const bell = live && (
    <NavLink
      to="/app/notifications"
      aria-label={t('notif.bell', { count: unread })}
      title={t('notif.title')}
      onClick={() => setOpen(false)}
      className={({ isActive }) =>
        cn(
          'relative grid size-11 place-items-center rounded-2xl text-xl transition',
          isActive ? 'bg-brand-700 text-white' : 'bg-slate-100 hover:bg-brand-50',
        )
      }
    >
      <span aria-hidden="true">🔔</span>
      {unread > 0 && (
        <span
          aria-hidden="true"
          className="absolute -end-1 -top-1 grid min-w-6 place-items-center rounded-full bg-rose-600 px-1.5 text-xs font-bold text-white ring-2 ring-white"
        >
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </NavLink>
  );

  const links = (onClick?: () => void) =>
    items.map((item) => (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.to === '/app'}
        onClick={onClick}
        className={({ isActive }) =>
          cn(
            'flex min-h-12 items-center gap-3 rounded-2xl px-4 text-base font-bold transition',
            isActive ? 'bg-brand-700 text-white' : 'text-slate-700 hover:bg-brand-50',
          )
        }
      >
        <span aria-hidden="true" className="text-xl">
          {item.icon}
        </span>
        <span className="flex-1">{t(item.label)}</span>
        {item.to === '/app/messages' && unreadMessages > 0 && (
          <span className="grid min-w-6 place-items-center rounded-full bg-rose-600 px-1.5 text-xs font-bold text-white">
            {unreadMessages}
            <span className="sr-only"> {t('msg.unread')}</span>
          </span>
        )}
      </NavLink>
    ));

  const onLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  // Save the language choice on the account so it follows the user across devices.
  const onLanguage = (language: 'ar' | 'fr' | 'en') => {
    if (!user || user.language === language) return;
    void api<{ user: typeof user }>('/auth/me', { method: 'PATCH', body: { language } })
      .then((r) => setUser(r.user))
      .catch(() => undefined);
  };

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[280px_1fr]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-xl focus:bg-white focus:p-3"
      >
        Skip to content
      </a>
      {/* Desktop sidebar */}
      {/* Scrolls on its own when the menu is taller than the screen. */}
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 overflow-y-auto border-e border-slate-100 bg-white p-5 lg:flex">
        <div className="flex items-center justify-between gap-2">
          <Logo />
          {bell}
        </div>
        <nav aria-label={t('nav.menu')} className="flex flex-col gap-1">
          {links()}
        </nav>
        <div className="mt-auto flex flex-col gap-3">
          <LanguageSwitcher onChange={onLanguage} />
          <button
            onClick={onLogout}
            className="min-h-11 rounded-2xl px-4 text-start font-bold text-rose-700 hover:bg-rose-50"
          >
            {t('nav.logout')}
          </button>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-100 bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
        <Logo />
        <div className="flex items-center gap-2">
          {bell}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="mobile-menu"
            className="min-h-11 min-w-11 rounded-2xl bg-slate-100 px-3 text-xl"
            aria-label={t('nav.menu')}
          >
            {open ? '✕' : '☰'}
          </button>
        </div>
      </header>
      {open && (
        <div
          id="mobile-menu"
          className="fixed inset-x-0 top-[65px] z-20 max-h-[calc(100dvh-65px)] overflow-y-auto border-b border-slate-100 bg-white p-4 shadow-lg lg:hidden"
        >
          <nav aria-label={t('nav.menu')} className="flex flex-col gap-1">
            {links(() => setOpen(false))}
          </nav>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <LanguageSwitcher onChange={onLanguage} />
            <button
              onClick={onLogout}
              className="min-h-11 rounded-2xl px-4 font-bold text-rose-700 hover:bg-rose-50"
            >
              {t('nav.logout')}
            </button>
          </div>
        </div>
      )}

      <main id="main" className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:py-10">
        <Outlet />
      </main>
    </div>
  );
}
