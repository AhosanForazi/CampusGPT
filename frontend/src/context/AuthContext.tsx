import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseAuthConfigured, supabase } from '../lib/supabaseClient';
import { authService, configureApiAuth, profileService } from '../services/api';
import type { UserProfile } from '../types';

export type AuthRoute =
  | 'landing'
  | 'login'
  | 'signup'
  | 'forgot-password'
  | 'reset-password'
  | 'app'
  | 'profile';

interface StoredAuthState {
  session: Session;
  user: User;
}

const STORAGE_KEY = 'campusgpt-auth-session';

interface AuthContextValue {
  isConfigured: boolean;
  isLoading: boolean;
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  sessionExpiredNotice: string | null;
  clearSessionExpiredNotice: () => void;
  route: AuthRoute;
  navigate: (nextRoute: AuthRoute) => void;
  signUp: (params: { email: string; password: string; fullName: string }) => Promise<{
    needsEmailVerification: boolean;
  }>;
  signIn: (params: { email: string; password: string }) => Promise<void>;
  resendVerificationEmail: (email: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateProfile: (payload: { fullName: string; department: string; studentId: string }) => Promise<void>;
  deleteAccount: (confirmation: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function pathToRoute(pathname: string, hash: string): AuthRoute {
  if (hash.includes('type=recovery')) {
    return 'reset-password';
  }
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/login') return 'login';
  if (clean === '/signup' || clean === '/register') return 'signup';
  if (clean === '/forgot-password') return 'forgot-password';
  if (clean === '/reset-password') return 'reset-password';
  if (clean === '/profile') return 'profile';
  if (clean === '/chat') return 'app';
  return 'landing';
}

function routeToPath(route: AuthRoute): string {
  switch (route) {
    case 'login': return '/login';
    case 'signup': return '/signup';
    case 'forgot-password': return '/forgot-password';
    case 'reset-password': return '/reset-password';
    case 'profile': return '/profile';
    case 'app': return '/chat';
    default: return '/';
  }
}

function readStoredAuth(): StoredAuthState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.session?.access_token && parsed?.user?.id) {
      return parsed;
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

function writeStoredAuth(state: StoredAuthState | null) {
  try {
    if (!state) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function extractAuthError(err: any, fallback = 'Authentication request failed.'): string {
  return err?.response?.data?.error || err?.message || fallback;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isLoading, setIsLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(null);
  const [route, setRoute] = useState<AuthRoute>(() =>
    pathToRoute(window.location.pathname, window.location.hash)
  );
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  const navigate = useCallback((nextRoute: AuthRoute) => {
    setRoute(nextRoute);
    const targetPath = routeToPath(nextRoute);
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(pathToRoute(window.location.pathname, window.location.hash));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!session?.access_token) {
      setProfile(null);
      return;
    }
    try {
      const data = await profileService.getProfile();
      setProfile(data);
    } catch {
      // Keep fallback metadata from verified session user
    }
  }, [session?.access_token]);

  useEffect(() => {
    configureApiAuth({
      getAccessToken: async () => {
        if (supabase) {
          const { data } = await supabase.auth.getSession();
          return data.session?.access_token ?? null;
        }
        const current = sessionRef.current;
        if (!current?.access_token) return null;
        const nowSec = Math.floor(Date.now() / 1000);
        if (current.expires_at && current.refresh_token && current.expires_at - nowSec < 60) {
          try {
            const refreshed = await authService.refresh(current.refresh_token);
            if (refreshed.session && refreshed.user) {
              setSession(refreshed.session);
              setUser(refreshed.user);
              writeStoredAuth({ session: refreshed.session, user: refreshed.user });
              return refreshed.session.access_token;
            }
          } catch {
            // Let 401 handler reset state cleanly if refresh fails
          }
        }
        return current.access_token;
      },
      onUnauthorized: () => {
        setSessionExpiredNotice('Your session has expired or is invalid. Please sign in again.');
        setSession(null);
        setUser(null);
        setProfile(null);
        writeStoredAuth(null);
        supabase?.auth.signOut().catch(() => {});
        navigate('login');
      }
    });
  }, [navigate]);

  useEffect(() => {
    // Mode A: Direct Supabase JS client when VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY are configured
    if (supabase) {
      let mounted = true;
      supabase.auth.getSession().then(({ data }) => {
        if (!mounted) return;
        const activeSession = data.session ?? null;
        setSession(activeSession);
        setUser(activeSession?.user ?? null);
        setIsLoading(false);

        const initialRoute = pathToRoute(window.location.pathname, window.location.hash);
        if (activeSession && (initialRoute === 'landing' || initialRoute === 'login' || initialRoute === 'signup')) {
          navigate('app');
        }
      });

      const { data: subscription } = supabase.auth.onAuthStateChange((event, nextSession) => {
        if (!mounted) return;
        setSession(nextSession);
        setUser(nextSession?.user ?? null);

        if (event === 'PASSWORD_RECOVERY') {
          navigate('reset-password');
          return;
        }

        if (event === 'SIGNED_OUT') {
          setProfile(null);
          if (window.location.pathname === '/chat' || window.location.pathname === '/profile') {
            navigate('login');
          }
        } else if (event === 'SIGNED_IN' && nextSession) {
          setSessionExpiredNotice(null);
          if (
            window.location.pathname === '/' ||
            window.location.pathname === '/login' ||
            window.location.pathname === '/signup'
          ) {
            navigate('app');
          }
        }
      });

      return () => {
        mounted = false;
        subscription.subscription.unsubscribe();
      };
    }

    // Mode B: Backend-proxied Supabase Auth (/api/auth/*) when frontend Supabase env vars are omitted
    let mounted = true;
    const bootstrapBackendAuth = async () => {
      try {
        const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        const hashToken = hashParams.get('access_token');
        const hashRefresh = hashParams.get('refresh_token');
        const hashType = hashParams.get('type');
        const hashExpiresIn = Number(hashParams.get('expires_in') || 3600);

        if (hashToken) {
          window.history.replaceState({}, '', window.location.pathname + window.location.search);
          const verified = await authService.getSessionUser(hashToken);
          if (!mounted) return;
          const nextSession = {
            access_token: hashToken,
            refresh_token: hashRefresh || '',
            expires_in: hashExpiresIn,
            expires_at: Math.floor(Date.now() / 1000) + hashExpiresIn,
            token_type: 'bearer',
            user: verified.user
          } as Session;
          setSession(nextSession);
          setUser(verified.user);
          writeStoredAuth({ session: nextSession, user: verified.user });
          navigate(hashType === 'recovery' ? 'reset-password' : 'app');
          return;
        }

        const stored = readStoredAuth();
        if (stored) {
          const nowSec = Math.floor(Date.now() / 1000);
          if (stored.session.expires_at && stored.session.expires_at <= nowSec + 30 && stored.session.refresh_token) {
            const refreshed = await authService.refresh(stored.session.refresh_token);
            if (!mounted) return;
            setSession(refreshed.session);
            setUser(refreshed.user);
            writeStoredAuth({ session: refreshed.session, user: refreshed.user });
          } else {
            const verified = await authService.getSessionUser(stored.session.access_token);
            if (!mounted) return;
            setSession(stored.session);
            setUser(verified.user);
            writeStoredAuth({ session: stored.session, user: verified.user });
          }

          const initialRoute = pathToRoute(window.location.pathname, window.location.hash);
          if (initialRoute === 'landing' || initialRoute === 'login' || initialRoute === 'signup') {
            navigate('app');
          }
        }
      } catch {
        if (!mounted) return;
        writeStoredAuth(null);
        setSession(null);
        setUser(null);
      } finally {
        if (mounted) setIsLoading(false);
      }
    };

    bootstrapBackendAuth();
    return () => {
      mounted = false;
    };
  }, [navigate]);

  useEffect(() => {
    if (session?.access_token) {
      refreshProfile();
    } else {
      setProfile(null);
    }
  }, [session?.access_token, refreshProfile]);

  const signUp = async ({ email, password, fullName }: { email: string; password: string; fullName: string }) => {
    try {
      if (supabase) {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/login`,
            data: { full_name: fullName.trim() }
          }
        });
        if (error) throw error;
        return { needsEmailVerification: Boolean(data.user && !data.session) };
      }

      const res = await authService.signUp({
        email: email.trim(),
        password,
        fullName: fullName.trim(),
        redirectTo: `${window.location.origin}/login`
      });
      if (res.session && res.user) {
        setSession(res.session);
        setUser(res.user);
        writeStoredAuth({ session: res.session, user: res.user });
        navigate('app');
      }
      return { needsEmailVerification: Boolean(res.needsEmailVerification) };
    } catch (err: any) {
      throw new Error(extractAuthError(err, 'Registration failed. Please try again.'));
    }
  };

  const signIn = async ({ email, password }: { email: string; password: string }) => {
    try {
      if (supabase) {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password
        });
        if (error) throw error;
        setSession(data.session);
        setUser(data.user);
        setSessionExpiredNotice(null);
        navigate('app');
        return;
      }

      const res = await authService.login({ email: email.trim(), password });
      setSession(res.session);
      setUser(res.user);
      writeStoredAuth({ session: res.session, user: res.user });
      setSessionExpiredNotice(null);
      navigate('app');
    } catch (err: any) {
      throw new Error(extractAuthError(err, 'Unable to sign in. Please verify your credentials.'));
    }
  };

  const resendVerificationEmail = async (email: string) => {
    try {
      if (supabase) {
        const { error } = await supabase.auth.resend({
          type: 'signup',
          email: email.trim(),
          options: { emailRedirectTo: `${window.location.origin}/login` }
        });
        if (error) throw error;
        return;
      }
      await authService.resendVerification({
        email: email.trim(),
        redirectTo: `${window.location.origin}/login`
      });
    } catch (err: any) {
      throw new Error(extractAuthError(err, 'Unable to resend verification email.'));
    }
  };

  const sendPasswordReset = async (email: string) => {
    try {
      if (supabase) {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/reset-password`
        });
        if (error) throw error;
        return;
      }
      await authService.forgotPassword({
        email: email.trim(),
        redirectTo: `${window.location.origin}/reset-password`
      });
    } catch (err: any) {
      throw new Error(extractAuthError(err, 'Unable to send reset email.'));
    }
  };

  const updatePassword = async (newPassword: string) => {
    try {
      if (supabase) {
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) throw error;
        return;
      }
      await authService.resetPassword(newPassword, session?.access_token);
    } catch (err: any) {
      throw new Error(extractAuthError(err, 'Unable to update password.'));
    }
  };

  const signOut = async () => {
    if (!supabase && session?.access_token) {
      await authService.logout();
    }
    writeStoredAuth(null);
    setProfile(null);
    setSession(null);
    setUser(null);
    if (supabase) {
      await supabase.auth.signOut().catch(() => {});
    }
    navigate('login');
  };

  const updateProfile = async (payload: { fullName: string; department: string; studentId: string }) => {
    const updated = await profileService.updateProfile(payload);
    setProfile(updated);
  };

  const deleteAccount = async (confirmation: string) => {
    await profileService.deleteAccount(confirmation);
    writeStoredAuth(null);
    setProfile(null);
    setSession(null);
    setUser(null);
    if (supabase) {
      await supabase.auth.signOut().catch(() => {});
    }
    navigate('landing');
  };

  return (
    <AuthContext.Provider
      value={{
        // Auth works either via direct Vite Supabase env vars OR Express-proxied Supabase Auth
        isConfigured: isSupabaseAuthConfigured || true,
        isLoading,
        session,
        user,
        profile,
        sessionExpiredNotice,
        clearSessionExpiredNotice: () => setSessionExpiredNotice(null),
        route,
        navigate,
        signUp,
        signIn,
        resendVerificationEmail,
        sendPasswordReset,
        updatePassword,
        signOut,
        refreshProfile,
        updateProfile,
        deleteAccount
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
