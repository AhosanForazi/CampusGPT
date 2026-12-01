import { extractBearerToken } from '../middleware/auth.js';
import { sanitizeText } from '../middleware/security.js';
import { supabaseAuthProxy } from '../services/supabaseAuthClient.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createAuthController({ authProxy = supabaseAuthProxy } = {}) {
  return {
    async signUp(req, res, next) {
      try {
        const email = sanitizeText(req.body?.email ?? '', 254).toLowerCase();
        const password = String(req.body?.password ?? '');
        const fullName = sanitizeText(req.body?.fullName ?? '', 100);
        const redirectTo = req.body?.redirectTo ? String(req.body.redirectTo) : null;

        if (!fullName) {
          return res.status(400).json({ success: false, error: 'Full name is required.' });
        }
        if (!EMAIL_RE.test(email)) {
          return res.status(400).json({ success: false, error: 'Please enter a valid email address.' });
        }
        if (password.length < 8 || password.length > 128) {
          return res.status(400).json({ success: false, error: 'Password must be between 8 and 128 characters.' });
        }

        const result = await authProxy.signUp({ email, password, fullName, redirectTo });
        return res.status(201).json({
          success: true,
          user: result.user,
          session: result.session,
          needsEmailVerification: result.needsEmailVerification
        });
      } catch (err) {
        next(err);
      }
    },

    async login(req, res, next) {
      try {
        const email = sanitizeText(req.body?.email ?? '', 254).toLowerCase();
        const password = String(req.body?.password ?? '');

        if (!EMAIL_RE.test(email) || !password) {
          return res.status(400).json({ success: false, error: 'Valid email and password are required.' });
        }

        const result = await authProxy.signInWithPassword({ email, password });
        return res.json({
          success: true,
          user: result.user,
          session: result.session
        });
      } catch (err) {
        next(err);
      }
    },

    async refresh(req, res, next) {
      try {
        const refreshToken = String(req.body?.refreshToken ?? '').trim();
        if (!refreshToken) {
          return res.status(400).json({ success: false, error: 'Refresh token is required.' });
        }
        const result = await authProxy.refreshSession({ refreshToken });
        return res.json({
          success: true,
          user: result.user,
          session: result.session
        });
      } catch (err) {
        next(err);
      }
    },

    async resendVerification(req, res, next) {
      try {
        const email = sanitizeText(req.body?.email ?? '', 254).toLowerCase();
        const redirectTo = req.body?.redirectTo ? String(req.body.redirectTo) : null;
        if (!EMAIL_RE.test(email)) {
          return res.status(400).json({ success: false, error: 'Please enter a valid email address.' });
        }
        await authProxy.resendVerification({ email, redirectTo });
        return res.json({ success: true, message: 'Verification email sent.' });
      } catch (err) {
        next(err);
      }
    },

    async forgotPassword(req, res, next) {
      try {
        const email = sanitizeText(req.body?.email ?? '', 254).toLowerCase();
        const redirectTo = req.body?.redirectTo ? String(req.body.redirectTo) : null;
        if (!EMAIL_RE.test(email)) {
          return res.status(400).json({ success: false, error: 'Please enter a valid email address.' });
        }
        await authProxy.sendPasswordReset({ email, redirectTo });
        return res.json({
          success: true,
          message: 'If an account exists for that email, a password reset link has been sent.'
        });
      } catch (err) {
        next(err);
      }
    },

    async resetPassword(req, res, next) {
      try {
        const password = String(req.body?.password ?? '');
        if (password.length < 8 || password.length > 128) {
          return res.status(400).json({ success: false, error: 'New password must be at least 8 characters long.' });
        }
        const bearerToken = extractBearerToken(req);
        if (!bearerToken) {
          return res.status(401).json({ success: false, error: 'Valid recovery session required.' });
        }
        const user = await authProxy.updatePassword({ bearerToken, password });
        return res.json({
          success: true,
          message: 'Password updated successfully.',
          user
        });
      } catch (err) {
        next(err);
      }
    },

    async logout(req, res, next) {
      try {
        const bearerToken = extractBearerToken(req);
        await authProxy.signOut({ bearerToken });
        return res.json({ success: true, message: 'Signed out successfully.' });
      } catch (err) {
        next(err);
      }
    },

    async getSessionUser(req, res) {
      return res.json({
        success: true,
        user: {
          id: req.user.id,
          email: req.user.email,
          email_confirmed_at: req.user.emailVerified ? new Date().toISOString() : null,
          user_metadata: { full_name: req.user.fullName }
        }
      });
    }
  };
}
