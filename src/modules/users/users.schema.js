import { z } from 'zod';

export const updateProfileSchema = z.object({
  full_name: z.string().trim().min(1).max(120).optional(),
  nickname: z.string().trim().min(1).max(60).optional(),
  username: z.string().trim().min(3).max(40).optional(),
  email: z.string().trim().email().max(254).optional(),
  phone_num: z.string().trim().min(8).max(20).optional(),
  birthdate: z.iso.date().optional(),
}).strict().refine(
  (profile) => Object.keys(profile).length > 0,
  { message: 'At least one profile field is required' }
);

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
  currentRefreshToken: z.string().min(32).max(256),
}).strict();

export const changePinSchema = z.object({
  currentPin: z.string().regex(/^\d{4,6}$/),
  newPin: z.string().regex(/^\d{4,6}$/),
}).strict();

export const feedbackSchema = z.object({
  subject: z.string().trim().min(1).max(160),
  message: z.string().trim().min(1).max(5000),
}).strict();

export const deleteAccountSchema = z.object({
  password: z.string().min(1).max(128),
}).strict();
