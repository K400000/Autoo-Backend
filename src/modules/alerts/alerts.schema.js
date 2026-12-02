import { z } from 'zod';

const hazardTypeCode = z.enum([
  'WILDFIRE',
  'FLOOD',
  'LANDSLIDE',
  'DROUGHT',
  'STORM',
  'EARTHQUAKE',
]);

export const reportAlertSchema = z.object({
  alertId: z.uuid().optional(),
  hazardTypeCode,
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  severityLevel: z.coerce.number().int().min(1).max(10),
  lat: z.coerce.number().min(5).max(21),
  lng: z.coerce.number().min(97).max(106),
}).strict();

export const confirmAlertSchema = z.object({
  description: z.string().trim().max(2000).optional(),
  severityLevel: z.coerce.number().int().min(1).max(10),
  lat: z.coerce.number().min(5).max(21),
  lng: z.coerce.number().min(97).max(106),
}).strict();

export const listAlertsSchema = z.object({
  hazardTypeCode: hazardTypeCode.optional(),
  province: z.string().trim().min(1).max(100).optional(),
  lat: z.coerce.number().min(5).max(21).optional(),
  lng: z.coerce.number().min(97).max(106).optional(),
  radiusMeters: z.coerce.number().int().min(1).max(100000).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict().refine(
  (query) => (query.lat === undefined) === (query.lng === undefined),
  { message: 'lat and lng must be provided together' }
);
