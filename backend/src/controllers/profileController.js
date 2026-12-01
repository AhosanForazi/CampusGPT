import { store } from '../database/store.js';
import { sanitizeText } from '../middleware/security.js';

export const profileController = {
  async getProfile(req, res, next) {
    try {
      const profile = await store.getProfile(req.user);
      res.json({ success: true, profile });
    } catch (err) {
      next(err);
    }
  },

  async updateProfile(req, res, next) {
    try {
      const fullName = sanitizeText(req.body?.fullName ?? '', 100);
      const department = sanitizeText(req.body?.department ?? '', 120);
      const studentId = sanitizeText(req.body?.studentId ?? '', 40);

      const profile = await store.upsertProfile(req.user, {
        fullName,
        department,
        studentId
      });

      res.json({
        success: true,
        message: 'Profile updated successfully.',
        profile
      });
    } catch (err) {
      next(err);
    }
  },

  async deleteAccount(req, res, next) {
    try {
      const confirmation = sanitizeText(req.body?.confirmation ?? '', 50);
      if (confirmation !== 'DELETE MY ACCOUNT') {
        return res.status(400).json({
          success: false,
          error: 'Account deletion requires exact confirmation text: DELETE MY ACCOUNT'
        });
      }

      await store.deleteUserAccountData(req.user.id);
      return res.json({
        success: true,
        message: 'Your account and all associated conversations have been permanently deleted.'
      });
    } catch (err) {
      next(err);
    }
  }
};
