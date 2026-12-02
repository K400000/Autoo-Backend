import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { writeRateLimiter } from '../../middlewares/rateLimiters.js';
import {
  uploadEvidenceImages,
  validateUploadedFileSignatures,
} from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import { listAlertsSchema, reportAlertSchema } from './alerts.schema.js';
import {
  createReport,
  getAlert,
  getAlertEvidence,
  listAlerts,
} from './alerts.controller.js';

const router = Router();
const alertParamsSchema = z.object({ alertId: z.uuid() }).strict();

router.get('/', validate(listAlertsSchema, 'query'), listAlerts);
router.post(
  '/reports',
  authenticate,
  authorize('VOLUNTEER'),
  writeRateLimiter,
  uploadEvidenceImages.array('images', 5),
  validateUploadedFileSignatures,
  validate(reportAlertSchema),
  createReport
);
router.get(
  '/:alertId/evidence',
  validate(alertParamsSchema, 'params'),
  getAlertEvidence
);
router.get('/:alertId', validate(alertParamsSchema, 'params'), getAlert);

export default router;
