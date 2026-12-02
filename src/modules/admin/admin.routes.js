import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { writeRateLimiter } from '../../middlewares/rateLimiters.js';
import { validate } from '../../middlewares/validate.js';
import {
  alertParamsSchema,
  adminPaginationSchema,
  applicationParamsSchema,
  feedbackParamsSchema,
  userParamsSchema,
} from './admin.query.schema.js';
import {
  alertReviewSchema,
  assignRoleSchema,
  feedbackStatusSchema,
  volunteerApplicationReviewSchema,
} from './admin.schema.js';
import {
  changeUserRole,
  getVolunteerApplicationDocuments,
  listFeedback,
  listVolunteerApplications,
  reviewApplication,
  reviewDisasterAlert,
  updateFeedback,
} from './admin.controller.js';

const router = Router();

router.use(authenticate, authorize('ADMIN'));
router.get(
  '/volunteer-applications',
  validate(adminPaginationSchema, 'query'),
  listVolunteerApplications
);
router.get(
  '/volunteer-applications/:applicationId/documents',
  validate(applicationParamsSchema, 'params'),
  getVolunteerApplicationDocuments
);
router.patch(
  '/volunteer-applications/:applicationId',
  writeRateLimiter,
  validate(applicationParamsSchema, 'params'),
  validate(volunteerApplicationReviewSchema),
  reviewApplication
);
router.patch(
  '/alerts/:alertId',
  writeRateLimiter,
  validate(alertParamsSchema, 'params'),
  validate(alertReviewSchema),
  reviewDisasterAlert
);
router.patch(
  '/users/:userId/role',
  writeRateLimiter,
  validate(userParamsSchema, 'params'),
  validate(assignRoleSchema),
  changeUserRole
);
router.get(
  '/feedback',
  validate(adminPaginationSchema, 'query'),
  listFeedback
);
router.patch(
  '/feedback/:feedbackId',
  writeRateLimiter,
  validate(feedbackParamsSchema, 'params'),
  validate(feedbackStatusSchema),
  updateFeedback
);
export default router;
