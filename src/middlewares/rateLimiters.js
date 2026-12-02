import rateLimit from 'express-rate-limit';

function createLimiter(limit, windowMs) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests; try again later',
      },
    },
  });
}

export const authRateLimiter = createLimiter(10, 15 * 60 * 1000);
export const passwordResetRateLimiter = createLimiter(3, 60 * 60 * 1000);
export const writeRateLimiter = createLimiter(30, 60 * 1000);