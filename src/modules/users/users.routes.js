import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { writeRateLimiter } from '../../middlewares/rateLimiters.js';
import {
  uploadIdentityDocuments,
  validateUploadedFileSignatures,
} from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import {
  changePasswordSchema,
  changePinSchema,
  deleteAccountSchema,
  feedbackSchema,
  updateProfileSchema,
} from './users.schema.js';
import {
  applyForVolunteer,
  createFeedback,
  deleteAccount,
  getProfile,
  getVolunteerApplication,
  updatePassword,
  updatePin,
  updateProfile,
} from './users.controller.js';

const router = Router();
const emptyBodySchema = z.object({}).strict();
const applicationFields = [
  { name: 'id_card_path', maxCount: 1 },
  { name: 'house_reg_path', maxCount: 1 },
  { name: 'portrait_path', maxCount: 1 },
  { name: 'education_cert_path', maxCount: 1 },
  { name: 'medical_cert_path', maxCount: 1 },
];

router.use(authenticate);
router.get('/me', getProfile);
router.patch('/me', validate(updateProfileSchema), updateProfile);
router.patch(
  '/me/password',
  writeRateLimiter,
  validate(changePasswordSchema),
  updatePassword
);
router.patch(
  '/me/pin',
  writeRateLimiter,
  validate(changePinSchema),
  updatePin
);
router.post(
  '/me/volunteer-applications',
  authorize('USER'),
  writeRateLimiter,
  uploadIdentityDocuments.fields(applicationFields),
  validateUploadedFileSignatures,
  validate(emptyBodySchema),
  applyForVolunteer
);
router.get('/me/volunteer-application', getVolunteerApplication);
router.post(
  '/me/feedback',
  writeRateLimiter,
  validate(feedbackSchema),
  createFeedback
);
router.delete(
  '/me',
  writeRateLimiter,
  validate(deleteAccountSchema),
  deleteAccount
);

export default router;
