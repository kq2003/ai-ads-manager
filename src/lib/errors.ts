// Typed errors thrown by services (Technical Design section 7). The API layer catches them and
// translates once: an HTTP status for route handlers, { ok: false, message } for server actions,
// { ok: false, reason, retryable } for agent tools.

export class AppError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
  // Names are written out because the production build minifies class names ("r"), and API
  // responses send the name to the browser (review finding F11).
  override name = "AppError";
}

/** A row that should exist doesn't. HTTP 404. */
export class NotFoundError extends AppError {
  override name = "NotFoundError";
}

/** A step was called out of order, e.g. generating before the brand kit is confirmed. HTTP 409. */
export class PreconditionError extends AppError {
  override name = "PreconditionError";
}

/** Input failed validation. HTTP 422. */
export class ValidationError extends AppError {
  override name = "ValidationError";
}

/** One of our per-hour limits was reached. HTTP 429. */
export class RateLimitError extends AppError {
  override name = "RateLimitError";
}

export type ExternalService = "shopify" | "firecrawl" | "gateway" | "storage" | "web";

/** An outside service failed or refused. HTTP 502. `reason` is a short machine-readable code. */
export class ExternalServiceError extends AppError {
  constructor(
    readonly service: ExternalService,
    readonly reason: string,
    message: string,
    retryable = false,
  ) {
    super(message, retryable);
  }
  override name = "ExternalServiceError";
}

export function httpStatusFor(error: unknown): number {
  if (error instanceof NotFoundError) return 404;
  if (error instanceof PreconditionError) return 409;
  if (error instanceof ValidationError) return 422;
  if (error instanceof RateLimitError) return 429;
  if (error instanceof ExternalServiceError) return 502;
  return 500;
}
