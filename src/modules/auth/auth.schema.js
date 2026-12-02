import { z } from 'zod';

const password = z.string().min(8).max(128);
const email = z.string().trim().email().max(254);

export const registerSchema = z.object({
  full_name: z.string().trim().min(1).max(120),
  nickname: z.string().trim().min(1).max(60),
  username: z.string().trim().min(3).max(40),
  email,
  phone_num: z.string().trim().min(8).max(20),
  birthdate: z.iso.date(),
  password,
  pin: z.string().regex(/^\d{4,6}$/),
}).strict();

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
}).strict();

export const refreshSchema = z.object({
  refreshToken: z.string().min(32).max(256),
}).strict();

export const passwordResetRequestSchema = z.object({
  identifier: z.string().trim().min(3).max(254),
}).strict();

export const passwordResetSchema = z.object({
  identifier: z.string().trim().min(3).max(254),
  code: z.string().regex(/^\d{6}$/),
  newPassword: password,
}).strict();

export const pinSchema = z.object({
  pin: z.string().regex(/^\d{4,6}$/),
}).strict();
