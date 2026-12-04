export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  const uploadErrorMessages = {
    LIMIT_FILE_SIZE: 'Each file must be within the configured file size limit.',
    LIMIT_FILE_COUNT: 'Too many files were included in this upload.',
    LIMIT_UNEXPECTED_FILE: 'Use the files field and stay within the configured file count limit.',
    LIMIT_FIELD_COUNT: 'Too many form fields were included in this upload.',
    LIMIT_FIELD_VALUE: 'A form field exceeded the configured size limit.',
    LIMIT_PART_COUNT: 'The upload contains too many parts.',
  };
  const statusCode = Number.isInteger(error.statusCode)
    ? error.statusCode
    : (typeof error.code === 'string' && error.code.startsWith('LIMIT_') ? (error.code === 'LIMIT_FILE_SIZE' ? 413 : 400) : (error.type === 'entity.too.large' ? 413 : (error.type === 'entity.parse.failed' ? 400 : 500)));
  const message = statusCode === 500
    ? 'Internal server error'
    : (uploadErrorMessages[error.code] ?? (error.type === 'entity.parse.failed' ? 'Invalid JSON payload' : error.message));

  if (process.env.NODE_ENV !== 'production') {
    console.error(`[${statusCode}] ${req.method} ${req.originalUrl}:`, error.stack ?? error.message);
  }

  res.status(statusCode).json({ success: false, message, ...(error.publicCode ? { code: error.publicCode } : {}) });
}
