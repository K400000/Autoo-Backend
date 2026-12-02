import { Router } from 'express';
import { validate } from '../../middlewares/validate.js';
import { weatherQuerySchema } from './weather.schema.js';
import { getFloodHistory, getForecast } from './weather.controller.js';

const router = Router();

router.get('/forecast', validate(weatherQuerySchema, 'query'), getForecast);
router.get(
  '/flood-recurrence',
  validate(weatherQuerySchema, 'query'),
  getFloodHistory
);

export default router;
