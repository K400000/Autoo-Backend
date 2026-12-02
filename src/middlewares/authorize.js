import { AppError } from '../utils/AppError.js';

export function authorize(...allowedRoles) {
  if (allowedRoles.length === 0) {
    throw new TypeError('At least one role must be allowed');
  }

  return function authorizeRequest(req, res, next) {
    if (!req.user) {
      return next(new AppError(401, 'AUTH_REQUIRED', 'Authentication required'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError(403, 'FORBIDDEN', 'You do not have permission'));
    }
    return next();
  };
}