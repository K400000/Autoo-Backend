import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import {
  authRateLimiter,
  passwordResetRateLimiter,
} from '../../middlewares/rateLimiters.js';
import { validate } from '../../middlewares/validate.js';
import {
  loginSchema,
  passwordResetRequestSchema,
  passwordResetSchema,
  pinSchema,
  refreshSchema,
  registerSchema,
} from './auth.schema.js';
import {
  completePasswordReset,
  login,
  logout,
  refresh,
  register,
  sendPasswordResetCode,
  verifyUserPin,
} from './auth.controller.js';

const router = Router();

router.post('/register', authRateLimiter, validate(registerSchema), register);
router.post('/login', authRateLimiter, validate(loginSchema), login);
router.post('/refresh', authRateLimiter, validate(refreshSchema), refresh);
router.post('/logout', authRateLimiter, validate(refreshSchema), logout);
router.post(
  '/password-reset/request',
  passwordResetRateLimiter,
  validate(passwordResetRequestSchema),
  sendPasswordResetCode
);
router.post(
  '/password-reset/complete',
  passwordResetRateLimiter,
  validate(passwordResetSchema),
  completePasswordReset
);
router.post(
  '/verify-pin',
  authenticate,
  authRateLimiter,
  validate(pinSchema),
  verifyUserPin
);

export default router;
