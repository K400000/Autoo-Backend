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
  console.error('API request failed', {
    name: error.name,
    code: error.code,
    status,
    method: req.method,
    path: req.path,
  });
  const message = status >= 500
    ? 'Internal server error'
    : isMulterError
      ? 'Uploaded file is invalid'
      : error.message;
  const code = status >= 500
    ? 'INTERNAL_ERROR'
    : isMulterError
      ? error.code || 'UPLOAD_INVALID'
      : error.code || 'REQUEST_ERROR';

  return res.status(status).json({
    error: {
      code,
      message,
    },
  });
}