import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import type { TwoFactorStatus, User } from '../api/types';

export const TWO_FACTOR_PATH = '/app/security';

/**
 * Admins and directors must turn on two-step sign-in before using the
 * platform (when the admin setting asks for it). The API enforces this; the
 * gate only sends them to the right page.
 */
export function useTwoFactorGate(user: Pick<User, 'role' | 'twoFactorEnabled'> | null) {
  const mayNeed =
    !!user && (user.role === 'admin' || user.role === 'director') && !user.twoFactorEnabled;
  const q = useQuery({
    queryKey: ['auth', '2fa'],
    queryFn: () => api<{ twoFactor: TwoFactorStatus }>('/auth/2fa'),
    enabled: mayNeed,
    staleTime: 60_000,
  });
  return {
    checking: mayNeed && q.isLoading,
    needsSetup: mayNeed && !!q.data?.twoFactor.required,
  };
}
