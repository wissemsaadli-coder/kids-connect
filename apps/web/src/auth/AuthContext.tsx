import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import i18n from '../i18n';
import { api, refreshSession, tokenStore } from '../api/client';
import type { User } from '../api/types';

interface Session {
  accessToken: string;
  user: User;
}

interface AuthState {
  user: User | null;
  ready: boolean;
  /** The user, or a ticket when a code from the authenticator app is still needed. */
  login: (identifier: string, password: string) => Promise<User | { ticket: string }>;
  loginTwoFactor: (ticket: string, code: string) => Promise<User>;
  setSession: (s: Session) => void;
  setUser: (u: User) => void;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const queryClient = useQueryClient();

  const setUser = useCallback((u: User) => {
    setUserState(u);
    if (u.language && u.language !== i18n.language) void i18n.changeLanguage(u.language);
  }, []);

  const setSession = useCallback(
    (s: Session) => {
      tokenStore.set(s.accessToken);
      setUser(s.user);
    },
    [setUser],
  );

  const clear = useCallback(() => {
    tokenStore.set(null);
    setUserState(null);
    queryClient.clear();
  }, [queryClient]);

  // Restore the session from the refresh cookie on first load.
  useEffect(() => {
    tokenStore.onSessionLost(clear);
    let cancelled = false;
    (async () => {
      if (await refreshSession()) {
        try {
          const { user: me } = await api<{ user: User }>('/auth/me');
          if (!cancelled) setUser(me);
        } catch {
          /* not signed in */
        }
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [clear, setUser]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      ready,
      setSession,
      setUser,
      async login(identifier, password) {
        const r = await api<Session | { twoFactorRequired: true; ticket: string }>('/auth/login', {
          method: 'POST',
          body: { identifier, password },
        });
        if ('ticket' in r) return { ticket: r.ticket };
        setSession(r);
        return r.user;
      },
      async loginTwoFactor(ticket, code) {
        const s = await api<Session>('/auth/login/2fa', {
          method: 'POST',
          body: { ticket, code },
        });
        setSession(s);
        return s.user;
      },
      async logout() {
        await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
        clear();
      },
      async logoutAll() {
        await api('/auth/logout-all', { method: 'POST' });
        clear();
      },
    }),
    [user, ready, setSession, setUser, clear],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
