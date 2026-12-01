import { Router } from 'express';
import { createAuthController } from '../controllers/authController.js';

export function createAuthRouter({ requireAuth, authActionRateLimiter, authProxy = undefined }) {
  const router = Router();
  const controller = createAuthController({ authProxy });

  router.post('/auth/signup', authActionRateLimiter, controller.signUp);
  router.post('/auth/login', authActionRateLimiter, controller.login);
  router.post('/auth/refresh', controller.refresh);
  router.post('/auth/resend', authActionRateLimiter, controller.resendVerification);
  router.post('/auth/forgot-password', authActionRateLimiter, controller.forgotPassword);
  router.post('/auth/reset-password', requireAuth, authActionRateLimiter, controller.resetPassword);
  router.post('/auth/logout', controller.logout);
  router.get('/auth/session', requireAuth, controller.getSessionUser);

  return router;
}
