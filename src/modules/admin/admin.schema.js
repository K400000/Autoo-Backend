import { z } from 'zod';

export const alertReviewSchema = z.object({
  status: z.enum(['VERIFIED', 'REJECTED', 'RESOLVED']),
  rejectReason: z.string().trim().min(1).max(1000).optional(),
}).strict().refine(
  (review) => review.status !== 'REJECTED' || Boolean(review.rejectReason),
  { message: 'A rejection reason is required' }
);

export const volunteerApplicationReviewSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  rejectReason: z.string().trim().min(1).max(1000).optional(),
}).strict().refine(
  (review) => review.status !== 'REJECTED' || Boolean(review.rejectReason),
  { message: 'A rejection reason is required' }
);

export const assignRoleSchema = z.object({
  role: z.enum(['USER', 'VOLUNTEER', 'RESCUE']),
}).strict();

export const feedbackStatusSchema = z.object({
  status: z.enum(['REVIEWED', 'CLOSED']),
}).strict();
