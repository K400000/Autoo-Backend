import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { validate } from '../../middlewares/validate.js';
import { listObservations } from './satellite.controller.js';
import { satelliteObservationsQuerySchema } from './satellite.schema.js';

const router = Router();

router.use(authenticate, authorize('ADMIN'));
router.get(
  '/observations',
  validate(satelliteObservationsQuerySchema, 'query'),
  listObservations
);

export default router;
