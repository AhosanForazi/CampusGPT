import { Router } from 'express';
import { profileController } from '../controllers/profileController.js';

export function createProfileRouter({ requireAuth, authActionRateLimiter }) {
  const router = Router();
  router.use('/profile', requireAuth);

  router.get('/profile', profileController.getProfile);
  router.put('/profile', authActionRateLimiter, profileController.updateProfile);
  router.delete('/profile', authActionRateLimiter, profileController.deleteAccount);

  return router;
}
