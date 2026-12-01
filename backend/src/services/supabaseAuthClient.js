import { config } from '../config/env.js';
import { getAllowedOrigins } from '../middleware/security.js';

function getAuthBaseUrl() {
  if (!config.useSupabase) {
    const err = new Error('Supabase Auth is not configured on the backend.');
    err.statusCode = 503;
    throw err;
  }
  return `${config.supabaseUrl.replace(/\/+$/, '')}/auth/v1`;
}

export function sanitizeRedirectUrl(requestedUrl) {
  const allowed = getAllowedOrigins(config);
  if (!requestedUrl || typeof requestedUrl !== 'string') {
    return `${config.clientUrl.replace(/\/+$/, '')}/login`;
  }
  try {
    const parsed = new URL(requestedUrl);
    if (allowed.has(parsed.origin)) {
      return parsed.toString();
    }
  } catch {
    // Fall back to configured safe clientUrl
  }
  return `${config.clientUrl.replace(/\/+$/, '')}/login`;
}

function formatSession(raw) {
  if (!raw || !raw.access_token) return null;
  const expiresIn = Number(raw.expires_in || 3600);
  const expiresAt = raw.expires_at
    ? Number(raw.expires_at)
    : Math.floor(Date.now() / 1000) + expiresIn;
  return {
    access_token: raw.access_token,
    refresh_token: raw.refresh_token || null,
    token_type: raw.token_type || 'bearer',
    expires_in: expiresIn,
    expires_at: expiresAt
  };
}

function formatUser(u) {
  if (!u || !u.id) return null;
  return {
    id: u.id,
    email: u.email || '',
    email_confirmed_at: u.email_confirmed_at || null,
    user_metadata: u.user_metadata || {},
    created_at: u.created_at || null
  };
}

async function callGoTrue(path, { method = 'POST', body = null, bearerToken = null, redirectTo = null } = {}) {
  const baseUrl = getAuthBaseUrl();
  const url = new URL(`${baseUrl}${path}`);
  if (redirectTo) {
    url.searchParams.set('redirect_to', sanitizeRedirectUrl(redirectTo));
  }

  const headers = {
    apikey: config.supabaseServiceKey,
    'Content-Type': 'application/json',
    Authorization: `Bearer ${bearerToken || config.supabaseServiceKey}`
  };

  const res = await fetch(url.toString(), {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const msg =
      data?.msg ||
      data?.error_description ||
      data?.message ||
      data?.error ||
      `Authentication request failed (${res.status})`;
    const err = new Error(msg);
    err.statusCode = res.status >= 400 && res.status < 600 ? res.status : 400;
    throw err;
  }

  return data;
}

export const supabaseAuthProxy = {
  async signUp({ email, password, fullName, redirectTo }) {
    const data = await callGoTrue('/signup', {
      method: 'POST',
      redirectTo,
      body: {
        email,
        password,
        data: { full_name: fullName }
      }
    });

    const user = formatUser(data?.user || (data?.id ? data : null));
    const session = formatSession(data?.session || (data?.access_token ? data : null));
    return {
      user,
      session,
      needsEmailVerification: Boolean(user && !session)
    };
  },

  async signInWithPassword({ email, password }) {
    const data = await callGoTrue('/token?grant_type=password', {
      method: 'POST',
      body: { email, password }
    });
    const session = formatSession(data);
    const user = formatUser(data?.user);
    if (!session || !user) {
      const err = new Error('Invalid email or password.');
      err.statusCode = 401;
      throw err;
    }
    return { user, session };
  },

  async refreshSession({ refreshToken }) {
    const data = await callGoTrue('/token?grant_type=refresh_token', {
      method: 'POST',
      body: { refresh_token: refreshToken }
    });
    const session = formatSession(data);
    const user = formatUser(data?.user);
    if (!session || !user) {
      const err = new Error('Unable to refresh session. Please sign in again.');
      err.statusCode = 401;
      throw err;
    }
    return { user, session };
  },

  async resendVerification({ email, redirectTo }) {
    await callGoTrue('/resend', {
      method: 'POST',
      redirectTo,
      body: { type: 'signup', email }
    });
  },

  async sendPasswordReset({ email, redirectTo }) {
    await callGoTrue('/recover', {
      method: 'POST',
      redirectTo,
      body: { email }
    });
  },

  async updatePassword({ bearerToken, password }) {
    const data = await callGoTrue('/user', {
      method: 'PUT',
      bearerToken,
      body: { password }
    });
    return formatUser(data);
  },

  async signOut({ bearerToken }) {
    if (!bearerToken) return;
    await callGoTrue('/logout', {
      method: 'POST',
      bearerToken
    }).catch(() => {});
  }
};
