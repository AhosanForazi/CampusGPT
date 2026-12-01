import { config } from '../config/env.js';
import { getSupabase } from '../database/store.js';

export function extractBearerToken(req) {
  const header = req.headers?.authorization || req.headers?.Authorization;
  if (!header || typeof header !== 'string') return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export async function verifySupabaseAccessToken(token) {
  if (!config.useSupabase) {
    throw new Error('Supabase Auth is not configured on backend.');
  }
  const sb = getSupabase();
  if (!sb) {
    throw new Error('Supabase client unavailable.');
  }

  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user?.id) {
    const authErr = new Error(error?.message || 'Invalid or expired authentication token.');
    authErr.statusCode = 401;
    throw authErr;
  }

  const u = data.user;
  return {
    id: u.id,
    email: u.email || '',
    fullName: u.user_metadata?.full_name || '',
    emailVerified: Boolean(u.email_confirmed_at),
    createdAt: u.created_at
  };
}

export function createAuthMiddleware({ verifyTokenFn = verifySupabaseAccessToken, logger = console } = {}) {
  return async function requireAuth(req, res, next) {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        return res.status(401).json({
          success: false,
          error: 'Authentication required. Please sign in to continue.'
        });
      }

      const verifiedUser = await verifyTokenFn(token);
      if (!verifiedUser || !verifiedUser.id) {
        return res.status(401).json({
          success: false,
          error: 'Invalid authentication session.'
        });
      }

      // Always overwrite any identity field strictly from verified server auth
      req.user = {
        id: String(verifiedUser.id),
        email: String(verifiedUser.email || ''),
        fullName: String(verifiedUser.fullName || ''),
        emailVerified: Boolean(verifiedUser.emailVerified)
      };

      return next();
    } catch (err) {
      logger.warn(
        `[Auth] Rejected request ${req.method} ${req.originalUrl || req.url}: reason=${err?.message || 'unauthorized'}`
      );
      return res.status(401).json({
        success: false,
        error: 'Session invalid or expired. Please sign in again.'
      });
    }
  };
}

export const requireAuth = createAuthMiddleware();
