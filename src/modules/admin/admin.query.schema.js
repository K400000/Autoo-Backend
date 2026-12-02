import { z } from 'zod';

export const adminPaginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();

export const applicationParamsSchema = z.object({
  applicationId: z.uuid(),
}).strict();

export const alertParamsSchema = z.object({
  alertId: z.uuid(),
}).strict();

export const userParamsSchema = z.object({
  userId: z.uuid(),
}).strict();

export const feedbackParamsSchema = z.object({
  feedbackId: z.uuid(),
}).strict();
