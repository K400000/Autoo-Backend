import { z } from 'zod';

export const weatherQuerySchema = z.object({
  lat: z.coerce.number().min(5).max(21),
  lng: z.coerce.number().min(97).max(106),
}).strict();
