import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseAuthConfigured, supabase } from '../lib/supabaseClient';
import { configureApiAuth, profileService } from '../services/api';
import type { UserProfile } from '../types';

export type AuthRoute =
  | 'landing'
  | 'login'
  | 'signup'
  | 'forgot-password'
  | 'reset-password'
  | 'app'
  | 'profile';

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

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isLoading, setIsLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(null);
  const [route, setRoute] = useState<AuthRoute>(() =>
    pathToRoute(window.location.pathname, window.location.hash)
  );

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
      // Fall back safely to basic verified auth user fields if backend is unreachable
    }
  }, [session?.access_token]);

  useEffect(() => {
    configureApiAuth({
      getAccessToken: async () => {
        if (!supabase) return null;
        const { data } = await supabase.auth.getSession();
        return data.session?.access_token ?? null;
      },
      onUnauthorized: () => {
        setSessionExpiredNotice('Your session has expired or is invalid. Please sign in again.');
        setSession(null);
        setUser(null);
        setProfile(null);
        supabase?.auth.signOut().catch(() => {});
        navigate('login');
      }
    });
  }, [navigate]);

  useEffect(() => {
    if (!supabase) {
      setIsLoading(false);
      return;
    }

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
  }, [navigate]);

  useEffect(() => {
    if (session?.access_token) {
      refreshProfile();
    } else {
      setProfile(null);
    }
  }, [session?.access_token, refreshProfile]);

  const signUp = async ({ email, password, fullName }: { email: string; password: string; fullName: string }) => {
    if (!supabase) throw new Error('Authentication service is not configured.');
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: `${window.location.origin}/login`,
        data: {
          full_name: fullName.trim()
        }
      }
    });
    if (error) throw error;
    return {
      needsEmailVerification: Boolean(data.user && !data.session)
    };
  };

  const signIn = async ({ email, password }: { email: string; password: string }) => {
    if (!supabase) throw new Error('Authentication service is not configured.');
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password
    });
    if (error) throw error;
    setSession(data.session);
    setUser(data.user);
    setSessionExpiredNotice(null);
    navigate('app');
  };

  const resendVerificationEmail = async (email: string) => {
    if (!supabase) throw new Error('Authentication service is not configured.');
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: {
        emailRedirectTo: `${window.location.origin}/login`
      }
    });
    if (error) throw error;
  };

  const sendPasswordReset = async (email: string) => {
    if (!supabase) throw new Error('Authentication service is not configured.');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`
    });
    if (error) throw error;
  };

  const updatePassword = async (newPassword: string) => {
    if (!supabase) throw new Error('Authentication service is not configured.');
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw error;
  };

  const signOut = async () => {
    setProfile(null);
    setSession(null);
    setUser(null);
    if (supabase) {
      await supabase.auth.signOut();
    }
    navigate('login');
  };

  const updateProfile = async (payload: { fullName: string; department: string; studentId: string }) => {
    const updated = await profileService.updateProfile(payload);
    setProfile(updated);
  };

  const deleteAccount = async (confirmation: string) => {
    await profileService.deleteAccount(confirmation);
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
        isConfigured: isSupabaseAuthConfigured,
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
