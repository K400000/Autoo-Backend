import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { requireStepUp } from '../../middlewares/stepUp.js';
import { writeRateLimiter } from '../../middlewares/rateLimiters.js';
import { validate } from '../../middlewares/validate.js';
import { createSOSSchema, paginationSchema } from './sos.schema.js';
import {
  acceptRequest,
  cancelRequest,
  createRequest,
  getRequestDetail,
  listMyRequests,
  listRequests,
  resolveRequest,
} from './sos.controller.js';

const router = Router();
const requestParamsSchema = z.object({ requestId: z.uuid() }).strict();
const validateRequestId = validate(requestParamsSchema, 'params');

router.use(authenticate);
router.get(
  '/',
  authorize('RESCUE'),
  validate(paginationSchema, 'query'),
  listRequests
);
router.get(
  '/mine',
  validate(paginationSchema, 'query'),
  listMyRequests
);
router.post(
  '/',
  requireStepUp('sos:create'),
  writeRateLimiter,
  validate(createSOSSchema),
  createRequest
);
router.patch(
  '/:requestId/cancel',
  writeRateLimiter,
  validateRequestId,
  cancelRequest
);
router.patch(
  '/:requestId/accept',
  authorize('RESCUE'),
  writeRateLimiter,
  validateRequestId,
  acceptRequest
);
router.patch(
  '/:requestId/resolve',
  authorize('RESCUE'),
  writeRateLimiter,
  validateRequestId,
  resolveRequest
);
router.get(
  '/:requestId',
  authorize('RESCUE'),
  validateRequestId,
  getRequestDetail
);

export default router;
