import { existsSync } from 'node:fs';
import path from 'node:path';
import { OpenAPIHono } from '@hono/zod-openapi';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { serveStatic } from 'hono/bun';
import { apiReference } from '@scalar/hono-api-reference';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import { sapHealthApp } from './routes/sap/health.js';
import { purchaseOrderApp } from './routes/sap/purchase-orders.js';
import { poNotesApp } from './routes/sap/po-notes.js';
import { poScheduleLinesApp } from './routes/sap/po-schedule-lines.js';
import { poAccountAssignmentsApp } from './routes/sap/po-account-assignments.js';
import { poPricingElementsApp } from './routes/sap/po-pricing-elements.js';
import { agentApp } from './routes/agent/index.js';
import { paymentTermsApp } from './routes/reference/payment-terms.js';
import { incotermsApp } from './routes/reference/incoterms.js';
import { clerkAuth } from './middleware/auth.js';
import { appAuth } from './middleware/app-auth.js';
import { anthropicGuard } from './middleware/anthropic-guard.js';
import {
  agentRateLimiter,
  loginRateLimiter,
} from './middleware/rate-limiter.js';
import { authApp } from './routes/auth.js';
import { createLogger } from './utils/logger.js';

const log = createLogger('app');

const app = new OpenAPIHono();

// Middleware
app.use('*', logger());
// TODO: Restrict CORS origins via env var (e.g. CORS_ORIGIN) — currently allows all origins.
app.use('*', cors());

// Simple password JWT auth — skipped when APP_PASSWORD is not configured
app.use('/api/*', appAuth);
app.use('/sap/*', appAuth);
app.use('/reference/*', appAuth);
app.use('/docs', appAuth);
app.use('/openapi.json', appAuth);

// Clerk JWT auth — skipped when CLERK_SECRET_KEY is not configured (local dev mode)
app.use('/sap/*', clerkAuth);
app.use('/api/agent/*', clerkAuth);

// Anthropic API key guard — 503 when ANTHROPIC_API_KEY is not set
app.use('/api/agent/parse', anthropicGuard);
app.use('/api/agent/parse/stream', anthropicGuard);
app.use('/api/agent/execute', anthropicGuard);
app.use('/api/agent/runs', anthropicGuard);
app.use('/api/agent/runs/*', anthropicGuard);

// Rate limiting for login endpoint (5 attempts per 60s per IP)
app.on('POST', '/api/auth/login', loginRateLimiter);

// Rate limiting for AI endpoints (only write operations that trigger AI calls)
app.use('/api/agent/parse', agentRateLimiter);
app.use('/api/agent/parse/stream', agentRateLimiter);
app.on('POST', '/api/agent/runs', agentRateLimiter);
app.on('POST', '/api/agent/runs/*', agentRateLimiter);

// Infrastructure health check (for load balancers / probes)
app.get('/health', (c) => c.json({ status: 'ok' }));

// SAP routes
app.route('/sap', sapHealthApp);
app.route('/sap', purchaseOrderApp);
app.route('/sap', poNotesApp);
app.route('/sap', poScheduleLinesApp);
app.route('/sap', poAccountAssignmentsApp);
app.route('/sap', poPricingElementsApp);

// Reference data routes — static lookup tables for payment terms and incoterms.
// No SAP credentials or user session required (gated by appAuth only).
app.route('/reference', paymentTermsApp);
app.route('/reference', incotermsApp);

// Auth routes
app.route('/api/auth', authApp);

// Agent routes
app.route('/api/agent', agentApp);

// Auto-generated OpenAPI 3.1 spec
app.doc31('/openapi.json', {
  openapi: '3.1.0',
  info: {
    title: 'SAP Integration API',
    version: '0.0.1',
    description: 'API for SAP S/4HANA integration services',
  },
  servers: [
    {
      url: 'http://localhost:3000',
      description: 'Local development',
    },
  ],
  'x-tagGroups': [
    {
      name: 'Purchase Orders',
      tags: [
        'Purchase Orders',
        'Purchase Order Notes',
        'Purchase Order Item Notes',
        'Schedule Lines',
        'Subcontracting Components',
        'Account Assignments',
        'Pricing Elements',
      ],
    },
    {
      name: 'AI Agent',
      tags: ['Agent'],
    },
    {
      name: 'Reference Data',
      tags: ['Reference Data'],
    },
    {
      name: 'Infrastructure',
      tags: ['SAP'],
    },
  ],
});

// Scalar API docs
app.get(
  '/docs',
  apiReference({
    spec: { url: '/openapi.json' },
    theme: 'kepler',
    layout: 'modern',
  }),
);

// Serve dashboard static assets (production builds from packages/dashboard/dist).
// DASHBOARD_DIST_PATH is a server-controlled env var, not user input.
// Validate it points to a path containing index.html to catch misconfig.
const dashboardRoot = (() => {
  const p =
    process.env.DASHBOARD_DIST_PATH ??
    new URL('../../dashboard/dist', import.meta.url).pathname;
  if (p && existsSync(path.join(p, 'index.html'))) return path.resolve(p);
  log.warn('Dashboard dist not found, static serving disabled', { path: p });
  return null;
})();
if (dashboardRoot) {
  app.use('/assets/*', serveStatic({ root: dashboardRoot }));
  app.use('/favicon.ico', serveStatic({ root: dashboardRoot }));

  // SPA fallback — serve index.html for non-API routes (client-side routing)
  const serveIndex = serveStatic({ root: dashboardRoot, path: 'index.html' });
  app.use('*', async (c, next) => {
    const reqPath = c.req.path;
    // Skip API/SAP/infra routes — let them hit the not-found handler
    if (
      reqPath.startsWith('/api') ||
      reqPath.startsWith('/sap') ||
      reqPath.startsWith('/assets') ||
      reqPath.startsWith('/reference') ||
      reqPath.startsWith('/health') ||
      reqPath === '/openapi.json' ||
      reqPath.startsWith('/docs') ||
      reqPath === '/favicon.ico'
    ) {
      return next();
    }
    return serveIndex(c, next);
  });
}

// Global not-found handler (API routes that don't match)
app.notFound((c) => {
  return c.json(
    { message: `Not Found - ${c.req.path}` },
    HttpStatusCodes.NOT_FOUND,
  );
});

// Global error handler
app.onError((err, c) => {
  log.error('Unhandled error', {
    method: c.req.method,
    path: c.req.path,
    error: err.message,
    stack: err.stack,
    name: err.name,
  });
  return c.json(
    { message: err.message },
    HttpStatusCodes.INTERNAL_SERVER_ERROR,
  );
});

export { app };
export type AppType = typeof app;
