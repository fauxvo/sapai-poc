import type { Context, MiddlewareHandler, Next } from 'hono';
import { jwt } from 'hono/jwt';
import { env } from '../config/environment.js';
import { createLogger } from '../utils/logger.js';

const logger = createLogger('app-auth');

/** Cached JWT middleware instance (lazily created, constant after first call). */
let _jwtMiddleware: MiddlewareHandler | null = null;
function getJwtMiddleware(): MiddlewareHandler {
  if (!_jwtMiddleware) {
    _jwtMiddleware = jwt({ secret: env.AUTH_SECRET!, alg: 'HS256' });
  }
  return _jwtMiddleware;
}

/**
 * Simple password-based JWT auth middleware.
 * When APP_PASSWORD / AUTH_SECRET are not configured, auth is skipped (dev mode).
 * Does not apply to /health (not under /api/ or /sap/).
 */
export async function appAuth(c: Context, next: Next) {
  if (!env.APP_PASSWORD || !env.AUTH_SECRET) {
    return next();
  }

  // Skip the login endpoint
  if (c.req.path === '/api/auth/login' && c.req.method === 'POST') {
    return next();
  }

  try {
    await getJwtMiddleware()(c, next);
  } catch (err) {
    logger.warn('App auth failed', {
      path: c.req.path,
      error: err instanceof Error ? err.message : 'Unknown error',
    });
    return c.json({ success: false, error: 'Invalid or expired token' }, 401);
  }
}
