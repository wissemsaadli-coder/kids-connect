import { Navigate, Outlet, useLocation } from 'react-router';
import type { Role } from '@kc/shared';
import { PageLoader } from '../components/ui';
import { useAuth } from './AuthContext';

/** UI guard only: the API enforces every permission on its side. */
export function RequireAuth({ roles }: { roles?: Role[] }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <PageLoader />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/app" replace />;
  return <Outlet />;
}

export function GuestOnly() {
  const { user, ready } = useAuth();
  if (!ready) return <PageLoader />;
  if (user) return <Navigate to="/app" replace />;
  return <Outlet />;
}
