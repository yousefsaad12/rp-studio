export class HttpError extends Error {
  constructor(status, code, details = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.code, ...err.details });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'INVALID_JSON' });
  }
  if (process.env.NODE_ENV !== 'test') {
    console.error('[api] Unhandled error:', err);
  }
  return res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
}
