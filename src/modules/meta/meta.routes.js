import { Router } from 'express';
import {
  getHazards,
  getHealth,
  getProvinces,
} from './meta.controller.js';

const router = Router();

router.get('/health', getHealth);
router.get('/hazard-types', getHazards);
router.get('/provinces', getProvinces);

export default router;
