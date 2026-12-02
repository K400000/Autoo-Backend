export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  console.error(error);

  const status = Number.isInteger(error.statusCode) ? error.statusCode : 500;
  const message = status >= 500 ? 'Internal server error' : error.message;

  return res.status(status).json({ message });
}