import { z } from 'zod';

export const createSOSSchema = z.object({
  hazardTypeCode: z.enum([
    'WILDFIRE',
    'FLOOD',
    'LANDSLIDE',
    'DROUGHT',
    'STORM',
    'EARTHQUAKE',
  ]),
  description: z.string().trim().max(2000).optional(),
  lat: z.coerce.number().min(5).max(21),
  lng: z.coerce.number().min(97).max(106),
}).strict();

export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();
