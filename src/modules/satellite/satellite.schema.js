import { z } from 'zod';

export const satelliteObservationsQuerySchema = z.object({
  source: z.enum(['NASA_FIRMS', 'GISTDA']).optional(),
  hazardTypeCode: z.enum([
    'WILDFIRE',
    'FLOOD',
    'LANDSLIDE',
    'DROUGHT',
    'STORM',
    'EARTHQUAKE',
  ]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();
