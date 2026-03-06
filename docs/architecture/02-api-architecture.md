# 2. API Architecture

## Overview

The API is a Hono application using `@hono/zod-openapi` for route definitions. Every route declares Zod request/response schemas, which auto-generate an OpenAPI 3.1 spec at `/openapi.json` and a Scalar docs UI at `/docs`.

## App Wiring (`src/app.ts`)

```
Middleware stack (applied in order):
  1. hono/logger         — request logging (all routes)
  2. hono/cors           — permissive CORS (all routes)
  3. clerkAuth           — JWT verification on /sap/* and /api/agent/*
  4. anthropicGuard      — 503 gate on AI endpoints when ANTHROPIC_API_KEY missing
  5. agentRateLimiter    — rate limiting on parse + run creation endpoints

Route mounts:
  GET  /health           — infrastructure liveness
  /sap/*                 — SAP entity routes (auth required)
  /reference/*           — public reference data (no auth)
  /api/agent/*           — AI pipeline routes (auth + API key required)
  GET  /openapi.json     — OpenAPI 3.1 spec
  GET  /docs             — Scalar API docs UI
```

## Middleware

### Authentication (`src/middleware/auth.ts`)
- Uses `@clerk/backend` to verify JWT tokens
- When `CLERK_SECRET_KEY` is unset, auth is bypassed (local dev mode)
- Sets `auth: { userId, sessionId }` on Hono context
- `getAuth(c)` helper safely extracts auth context

### Anthropic Guard (`src/middleware/anthropic-guard.ts`)
- Returns HTTP 503 with descriptive error when `ANTHROPIC_API_KEY` is not configured
- Applied only to AI pipeline endpoints

### Rate Limiter (`src/middleware/rate-limiter.ts`)
- `hono-rate-limiter` with configurable window/max
- Key derivation: `userId` > `x-forwarded-for` > `x-real-ip` > UA hash
- Returns 429 with `retryAfter` header

## Response Envelope

All routes return a consistent envelope:

```json
// Success
{ "success": true, "data": { ... } }

// Error
{ "success": false, "error": { "httpStatus": 404, "code": "NOT_FOUND", "message": "...", "details": [] } }
```

## Error Handling (`src/schemas/error.ts`)

- `sapErrorResponses` — shared error response definitions spread into every SAP route (400, 401, 403, 404, 409, 500)
- `mapSapStatus(error)` — maps SAP HTTP codes to typed `SapErrorStatus`
- `parseSapError(error)` — extracts structured error from SAP OData response bodies (digs through `response.data`, `rootCause`, `cause` chains)
- `sanitize<T>(data)` — JSON round-trip to strip SAP SDK internals (BigNumber → number, Date → ISO string)

## Endpoints Summary

### SAP Routes (`/sap`)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/sap/health` | SAP connectivity check |
| GET | `/sap/purchase-orders` | List POs (filterable) |
| GET | `/sap/purchase-orders/{id}` | Get PO with items |
| POST | `/sap/purchase-orders` | Create PO (deep insert) |
| PATCH | `/sap/purchase-orders/{id}` | Update PO header |
| DELETE | `/sap/purchase-orders/{id}` | Soft-delete PO |
| GET | `/sap/purchase-orders/{id}/items` | List PO items |
| GET | `/sap/purchase-orders/{id}/items/{itemId}` | Get single item |
| POST | `/sap/purchase-orders/{id}/items` | Add item to PO |
| PATCH | `/sap/purchase-orders/{id}/items/{itemId}` | Update item |
| DELETE | `/sap/purchase-orders/{id}/items/{itemId}` | Soft-delete item |
| POST | `/sap/purchase-orders/{id}/items/batch-delete` | Batch delete items (max 100) |
| POST | `/sap/purchase-orders/{id}/items/batch-update` | Batch update items (max 100) |
| GET | `/sap/purchase-orders/{id}/notes` | List header notes |
| POST | `/sap/purchase-orders/{id}/notes` | Create header note |
| GET | `/sap/purchase-orders/{id}/notes/{type}/{lang}` | Get note by key |
| PATCH | `/sap/purchase-orders/{id}/notes/{type}/{lang}` | Update note |
| DELETE | `/sap/purchase-orders/{id}/notes/{type}/{lang}` | Delete note |
| GET | `/sap/purchase-orders/{id}/items/{itemId}/notes` | List item notes |
| POST | `/sap/purchase-orders/{id}/items/{itemId}/notes` | Create item note |
| GET | `/sap/purchase-orders/{id}/items/{itemId}/notes/{type}/{lang}` | Get item note |
| PATCH | `/sap/purchase-orders/{id}/items/{itemId}/notes/{type}/{lang}` | Update item note |
| DELETE | `/sap/purchase-orders/{id}/items/{itemId}/notes/{type}/{lang}` | Delete item note |
| GET | `/sap/purchase-orders/{id}/items/{itemId}/schedule-lines` | List schedule lines |
| POST | `/sap/purchase-orders/{id}/items/{itemId}/schedule-lines` | Create schedule line |
| GET | `/sap/purchase-orders/{id}/items/{itemId}/schedule-lines/{lineId}` | Get schedule line |
| PATCH | `/sap/purchase-orders/{id}/items/{itemId}/schedule-lines/{lineId}` | Update schedule line |
| DELETE | `/sap/purchase-orders/{id}/items/{itemId}/schedule-lines/{lineId}` | Delete schedule line |
| GET | `.../schedule-lines/{lineId}/components` | List subcontracting components |
| GET | `.../components/{reservationItem}/{recordType}` | Get component |
| PATCH | `.../components/{reservationItem}/{recordType}` | Update component |
| DELETE | `.../components/{reservationItem}/{recordType}` | Delete component |
| GET | `/sap/purchase-orders/{id}/items/{itemId}/account-assignments` | List account assignments |
| POST | `/sap/purchase-orders/{id}/items/{itemId}/account-assignments` | Create assignment |
| GET | `.../account-assignments/{num}` | Get assignment |
| PATCH | `.../account-assignments/{num}` | Update assignment |
| DELETE | `.../account-assignments/{num}` | Delete assignment |
| GET | `/sap/purchase-orders/{id}/items/{itemId}/pricing-elements` | List pricing elements |
| GET | `.../pricing-elements/{doc}/{docItem}/{step}/{counter}` | Get pricing element |
| PATCH | `.../pricing-elements/{doc}/{docItem}/{step}/{counter}` | Update pricing element |
| DELETE | `.../pricing-elements/{doc}/{docItem}/{step}/{counter}` | Delete pricing element |

### Reference Routes (`/reference`, no auth)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/reference/payment-terms` | Static list of 10 payment term codes |
| GET | `/reference/incoterms` | Static list of Incoterms 2020 + 2010 |

### Agent Routes (`/api/agent`)

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/agent/runs` | Create + start pipeline run |
| GET | `/api/agent/runs` | List runs (filterable by status) |
| GET | `/api/agent/runs/:id` | Get run with all stages |
| PATCH | `/api/agent/runs/:id` | Rename a run |
| DELETE | `/api/agent/runs/:id` | Delete run and stages |
| POST | `/api/agent/runs/:id/continue` | Continue paused run (step mode) |
| POST | `/api/agent/runs/:id/retry` | Retry failed run from failed stage |
| POST | `/api/agent/runs/:id/approve` | Approve pending plan |
| POST | `/api/agent/runs/:id/reject` | Reject pending plan |
| GET | `/api/agent/runs/:id/stream` | SSE stream for real-time updates |
| GET | `/api/agent/conversations` | List conversations |
| POST | `/api/agent/conversations` | Create conversation |
| GET | `/api/agent/conversations/:id` | Get conversation with messages |
| PATCH | `/api/agent/conversations/:id` | Update conversation |
| DELETE | `/api/agent/conversations/:id` | Delete conversation (cascade) |
| GET | `/api/agent/history` | Audit log (filterable by phase) |
| GET | `/api/agent/intents` | Full intent registry |
| POST | `/api/agent/parse` | Legacy: parse message |
| POST | `/api/agent/parse/stream` | Legacy: parse with SSE |
| POST | `/api/agent/execute` | Legacy: execute plan |

## Startup (`src/index.ts`)

1. Load `.env` configuration
2. Run Drizzle SQLite migrations
3. Crash recovery: mark any non-terminal pipeline runs as `failed`
4. Export Bun fetch handler on configured `PORT`
