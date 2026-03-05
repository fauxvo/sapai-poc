import { rateLimiter } from 'hono-rate-limiter';
import type { Context } from 'hono';
import { env } from '../config/environment.js';
import { getAuth } from './auth.js';

/** IP-based key generator for unauthenticated endpoints. */
function ipKeyGenerator(c: Context): string {
  const forwarded = c.req.header('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  const realIp = c.req.header('x-real-ip');
  if (realIp) return realIp;
  const ua = c.req.header('user-agent') ?? '';
  const accept = c.req.header('accept') ?? '';
  return `anon:${ua}:${accept}`;
}

/**
 * Rate limiter for AI agent endpoints.
 * Uses userId from auth context when available, falls back to IP.
 */
export const agentRateLimiter = rateLimiter({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX,
  keyGenerator: (c: Context) => {
    const auth = getAuth(c);
    if (auth?.userId) return auth.userId;
    return ipKeyGenerator(c);
  },
  handler: (c: Context) => {
    const retryAfter = Math.ceil(env.RATE_LIMIT_WINDOW_MS / 1000);
    return c.json(
      {
        success: false,
        error: `Too many requests. Please try again in ${retryAfter} seconds.`,
        retryAfter,
      },
      429,
      { 'Retry-After': String(retryAfter) },
    );
  },
});

/** Strict rate limiter for login endpoint — 5 attempts per 60s per IP. */
export const loginRateLimiter = rateLimiter({
  windowMs: 60_000,
  limit: 5,
  keyGenerator: (c: Context) => `login:${ipKeyGenerator(c)}`,
  handler: (c: Context) =>
    c.json(
      {
        success: false,
        error: 'Too many login attempts. Please try again in 60 seconds.',
      },
      429,
      { 'Retry-After': '60' },
    ),
});
