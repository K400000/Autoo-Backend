import { AppError } from '../utils/AppError.js';
import { verifyStepUpToken } from '../utils/tokens.js';

export function requireStepUp(scope) {
  return function verifyStepUp(req, res, next) {
    const token = req.get('x-step-up-token');
    if (!token || !req.user) {
      return next(new AppError(403, 'STEP_UP_REQUIRED', 'Step-up verification required'));
    }

    try {
      const claims = verifyStepUpToken(token);
      if (claims.sub !== req.user.id || claims.scope !== scope) {
        throw new AppError(403, 'STEP_UP_INVALID', 'Step-up token is invalid for this action');
      }
      return next();
    } catch (error) {
      if (error instanceof AppError) {
        return next(error);
      }
      if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
        return next(new AppError(403, 'STEP_UP_INVALID', 'Step-up token is invalid or expired'));
      }
      return next(error);
    }
  };
}