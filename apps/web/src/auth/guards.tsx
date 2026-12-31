import { Navigate, Outlet, useLocation } from 'react-router';
import type { Role } from '@kc/shared';
import { PageLoader } from '../components/ui';
import type { User } from '../api/types';
import { DEMO } from '../lib/demo';
import { useAuth } from './AuthContext';
import { TWO_FACTOR_PATH, useTwoFactorGate } from './twoFactor';

const PENDING_TEACHER_PATHS = ['/app/application', '/app/profile'];

/** Teachers and school directors waiting for their account to be approved. */
export function isPendingTeacher(user: Pick<User, 'role' | 'status'>) {
  return (user.role === 'teacher' || user.role === 'director') && user.status === 'pending';
}

/** UI guard only: the API enforces every permission on its side. */
export function RequireAuth({ roles }: { roles?: Role[] }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  const gate = useTwoFactorGate(user);
  if (!ready || gate.checking) return <PageLoader />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  // Admins and directors first turn on two-step sign-in.
  if (gate.needsSetup && location.pathname.replace(/\/$/, '') !== TWO_FACTOR_PATH) {
    return <Navigate to={TWO_FACTOR_PATH} replace />;
  }
  // A teacher waiting for approval only has their application and profile.
  if (
    isPendingTeacher(user) &&
    !PENDING_TEACHER_PATHS.includes(location.pathname.replace(/\/$/, ''))
  ) {
    return <Navigate to="/app/application" replace />;
  }
  if (roles && !roles.includes(user.role)) return <Navigate to="/app" replace />;
  return <Outlet />;
}

export function GuestOnly() {
  const { user, ready } = useAuth();
  // The demo shows its sign-in page at once, even while its server wakes up.
  if (!ready && !DEMO) return <PageLoader />;
  if (user) return <Navigate to="/app" replace />;
  return <Outlet />;
}
