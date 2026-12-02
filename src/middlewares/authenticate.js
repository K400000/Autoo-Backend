import pool from '../config/db.js';
import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../utils/tokens.js';

export async function authenticate(req, res, next) {
  const authorization = req.get('authorization');
  const match = authorization?.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    return next(new AppError(401, 'AUTH_REQUIRED', 'Authentication required'));
  }

  try {
    const claims = verifyAccessToken(match[1]);
    if (typeof claims.sub !== 'string') {
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid access token');
    }

    const result = await pool.query(
      `SELECT id, role
       FROM users
       WHERE id = $1 AND deleted_at IS NULL`,
      [claims.sub]
    );

    if (result.rowCount !== 1) {
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid access token');
    }

    req.user = result.rows[0];
    return next();
  } catch (error) {
    if (error instanceof AppError) {
      return next(error);
    }
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return next(new AppError(401, 'INVALID_TOKEN', 'Invalid or expired access token'));
    }
    return next(error);
  }
}