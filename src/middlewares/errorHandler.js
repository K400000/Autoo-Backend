export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  const isMulterError = error.name === 'MulterError';
  const status = Number.isInteger(error.statusCode)
    ? error.statusCode
    : isMulterError
      ? error.code === 'LIMIT_FILE_SIZE' ? 413 : 400
      : 500;
  const isAppError = error.name === 'AppError';
  console.error('API request failed', {
    name: error.name,
    code: error.code,
    status,
    method: req.method,
    path: req.path,
  });
  const message = isAppError
    ? error.message
    : isMulterError
      ? 'Uploaded file is invalid'
      : 'Internal server error';
  const code = isAppError
    ? error.code
    : isMulterError
      ? error.code || 'UPLOAD_INVALID'
      : 'INTERNAL_ERROR';

  return res.status(status).json({
    error: {
      code,
      message,
    },
  });
}