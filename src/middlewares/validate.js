import { AppError } from '../utils/AppError.js';

export function validate(schema, target = 'body') {
  if (!['body', 'query', 'params'].includes(target)) {
    throw new TypeError('Validation target must be body, query, or params');
  }

  return function validateRequest(req, res, next) {
    const result = schema.safeParse(req[target]);
    if (!result.success) {
      return next(
        new AppError(400, 'VALIDATION_ERROR', 'Request data is invalid')
      );
    }

    if (!req.validated) {
      req.validated = {};
    }
    req.validated[target] = result.data;
    return next();
  };
}