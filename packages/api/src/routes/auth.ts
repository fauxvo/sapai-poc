import { createHmac, timingSafeEqual } from 'node:crypto';
import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { sign } from 'hono/jwt';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import jsonContent from 'stoker/openapi/helpers/json-content';
import { env } from '../config/environment.js';

const TOKEN_TTL_SHORT = 86400; // 24 hours
const TOKEN_TTL_LONG = 14 * 86400; // 14 days

/** Constant-time comparison via HMAC — prevents length-leaking side-channel. */
function safeCompare(a: string, b: string): boolean {
  const key = env.AUTH_SECRET!;
  const hmacA = createHmac('sha256', key).update(a).digest();
  const hmacB = createHmac('sha256', key).update(b).digest();
  return timingSafeEqual(hmacA, hmacB);
}

const LoginBodySchema = z
  .object({
    password: z.string().min(1),
    rememberMe: z.boolean().optional().default(false),
  })
  .openapi('LoginBody');

const LoginResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ token: z.string() }),
  })
  .openapi('LoginResponse');

const SessionResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ valid: z.literal(true) }),
  })
  .openapi('SessionResponse');

const AuthErrorSchema = z
  .object({
    success: z.literal(false),
    error: z.string(),
  })
  .openapi('AuthError');

const loginRoute = createRoute({
  method: 'post',
  path: '/login',
  tags: ['Auth'],
  summary: 'Login with shared password',
  request: {
    body: jsonContent(LoginBodySchema, 'Login credentials'),
  },
  responses: {
    [HttpStatusCodes.OK]: jsonContent(LoginResponseSchema, 'Login successful'),
    [HttpStatusCodes.UNAUTHORIZED]: jsonContent(
      AuthErrorSchema,
      'Invalid password',
    ),
    [HttpStatusCodes.SERVICE_UNAVAILABLE]: jsonContent(
      AuthErrorSchema,
      'Auth not configured',
    ),
  },
});

const sessionRoute = createRoute({
  method: 'get',
  path: '/session',
  tags: ['Auth'],
  summary: 'Validate current session',
  responses: {
    [HttpStatusCodes.OK]: jsonContent(
      SessionResponseSchema,
      'Session is valid',
    ),
    [HttpStatusCodes.UNAUTHORIZED]: jsonContent(
      AuthErrorSchema,
      'Invalid or expired token',
    ),
  },
});

export const authApp = new OpenAPIHono()
  .openapi(loginRoute, async (c) => {
    if (!env.APP_PASSWORD || !env.AUTH_SECRET) {
      return c.json(
        { success: false as const, error: 'Auth not configured' },
        HttpStatusCodes.SERVICE_UNAVAILABLE,
      );
    }

    const { password, rememberMe } = c.req.valid('json');

    if (!safeCompare(password, env.APP_PASSWORD)) {
      return c.json(
        { success: false as const, error: 'Invalid password' },
        HttpStatusCodes.UNAUTHORIZED,
      );
    }

    const ttl = rememberMe ? TOKEN_TTL_LONG : TOKEN_TTL_SHORT;
    const now = Math.floor(Date.now() / 1000);
    const token = await sign(
      { sub: 'app', iat: now, exp: now + ttl },
      env.AUTH_SECRET,
    );

    return c.json(
      { success: true as const, data: { token } },
      HttpStatusCodes.OK,
    );
  })
  .openapi(sessionRoute, async (c) => {
    // Belt-and-suspenders: verify JWT payload exists (set by middleware)
    const payload = c.get('jwtPayload');
    if (!payload) {
      return c.json(
        { success: false as const, error: 'Invalid or expired token' },
        HttpStatusCodes.UNAUTHORIZED,
      );
    }
    return c.json(
      { success: true as const, data: { valid: true as const } },
      HttpStatusCodes.OK,
    );
  });
