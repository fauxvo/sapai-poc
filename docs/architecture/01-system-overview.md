# 1. System Overview

## What is SAPAI-POC?

SAPAI-POC is a platform that wraps SAP S/4HANA OData APIs with a typed REST API and an AI-powered dashboard. Users interact with SAP Purchase Orders through natural language — the AI pipeline translates requests into validated, safe SAP API calls.

## Monorepo Structure

```
sapai-poc/
├── package.json              # Bun workspaces root
├── turbo.json                # Turborepo task orchestration
├── tsconfig.json             # Shared TypeScript config (ES2022, strict, bundler resolution)
├── eslint.config.mjs         # ESLint 9 flat config + prettier
├── .prettierrc               # Single quotes, trailing commas, 80 char width
├── docs/                     # Project documentation
├── .changeset/               # Changesets for versioning
├── .github/workflows/        # Claude Code GitHub Actions (PR review, issue triage)
└── packages/
    ├── api/                  # @sapai-poc/api — Hono backend (port 3000)
    ├── dashboard/            # @sapai-poc/dashboard — React frontend (Vite dev server)
    └── shared/               # @sapai-poc/shared — Shared TypeScript types
```

## Package Manager & Build

- **Bun** for all package operations (`bun install`, `bun run build`, `bun run dev`)
- **Turborepo** orchestrates cross-package tasks (`build`, `dev`, `lint`, `typecheck`, `test`)
- **Exception**: `npm test` for running tests (Vitest)
- Build order enforced via Turbo `^build` dependency — `shared` builds first

## Packages

### `@sapai-poc/shared`
Shared TypeScript type definitions consumed by both `api` and `dashboard`. No runtime dependencies.

Key exports:
- API envelope types: `ApiResponse<T>`, `ApiError`, `PaginationParams`, `PaginatedResponse<T>`
- Agent pipeline types: intents, parse results, entity resolution, execution plans, pipeline runs/stages
- Pipeline stage names: `decomposing → parsing → validating → resolving → guarding → planning → executing`
- Pipeline run statuses: `running`, `completed`, `failed`, `awaiting_approval`, `paused_at_<stage>`
- Security guardrail types: `GuardSeverity`, `GuardViolation`, `SecurityGuardrailsResult`
- Decomposition types: `DecomposedFieldChange`, `QuantityContext`, `QuantityChangeType`

### `@sapai-poc/api`
Hono backend running on Bun. Exposes:
- `/sap/*` — Typed REST endpoints wrapping SAP OData
- `/api/agent/*` — AI pipeline endpoints (parse, execute, pipeline runs, SSE streaming)
- `/reference/*` — Public reference data (payment terms, incoterms)
- `/docs` — Scalar API documentation UI (auto-generated from OpenAPI 3.1 spec)

### `@sapai-poc/dashboard`
React 19 frontend with TanStack Router (file-based routing) and TanStack React Query. Pipeline-run-centric UI showing real-time stage progress via SSE.

## Tech Stack Summary

| Layer | Technology |
|-------|-----------|
| Runtime | Bun |
| API Framework | Hono + `@hono/zod-openapi` |
| SAP Connectivity | SAP Cloud SDK (`@sap-cloud-sdk/*`) |
| AI/LLM | Anthropic Claude (`@anthropic-ai/sdk`) |
| Database | SQLite via Drizzle ORM (`bun:sqlite`) |
| Auth | Clerk (`@clerk/backend` + `@clerk/clerk-react`) |
| Frontend | React 19, Vite 6, Tailwind CSS v4 |
| Routing (FE) | TanStack Router |
| Data Fetching (FE) | TanStack React Query v5 |
| API Docs | Scalar (`@scalar/hono-api-reference`) |
| Testing | Vitest |

## Configuration

Environment variables (Zod-validated at startup):

| Variable | Default | Purpose |
|----------|---------|---------|
| `SAP_BASE_URL` | — | SAP S/4HANA system URL |
| `SAP_CLIENT` | — | SAP client number |
| `SAP_USERNAME` / `SAP_PASSWORD` | — | Basic auth credentials |
| `SAP_LANGUAGE` | `EN` | SAP language key |
| `SAP_TIMEOUT_MS` | `30000` | Request timeout |
| `SAP_MAX_RETRIES` | `3` | Retry count |
| `SAP_TRUST_ALL_CERTS` | `false` | Skip TLS verification (dev only) |
| `PORT` | `3000` | API server port |
| `DB_PATH` | `./data/sapai-poc.db` | SQLite database path |
| `ANTHROPIC_API_KEY` | — | Claude API key (optional, gates AI features) |
| `ANTHROPIC_MODEL` | `claude-sonnet-4-5-20250929` | Model for intent parsing |
| `AGENT_CONFIDENCE_THRESHOLD` | `0.6` | Minimum confidence to proceed |
| `CLERK_SECRET_KEY` | — | Clerk auth (optional, skipped in local dev) |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Rate limiter window |
| `RATE_LIMIT_MAX` | `10` | Max requests per window |

## Database

SQLite via Drizzle ORM with WAL mode and foreign keys enabled.

| Table | Purpose |
|-------|---------|
| `conversations` | Multi-turn conversation sessions |
| `messages` | User/agent messages within conversations |
| `execution_plans` | Stored plans (pending/approved/rejected/executed) |
| `pipeline_runs` | Pipeline run state, mode, current stage |
| `pipeline_stages` | Per-stage state, input/output, progress items, cost |
| `audit_log` | Immutable log of every pipeline phase with token usage |
| `conversation_entities` | Active entity context (PO numbers, item IDs) per conversation |

## How It All Connects

```
User (Dashboard)
  │
  ├── Natural language message ──→ POST /api/agent/runs
  │                                    │
  │                                    ▼
  │                              AI Pipeline (7 stages)
  │                              ┌─ decomposing (optional LLM call)
  │                              ├─ parsing (LLM: intent classification)
  │                              ├─ validating (required field checks)
  │                              ├─ resolving (SAP API calls to verify entities)
  │                              ├─ guarding (26 business rules)
  │                              ├─ planning (build execution plan)
  │                              └─ executing (SAP API writes)
  │                                    │
  │   SSE stream ◄─────────────────────┤ (real-time stage updates)
  │                                    │
  │                                    ▼
  │                              SAP S/4HANA OData
  │                              (Purchase Orders, Items, Notes, etc.)
  │
  └── Direct API calls ──→ /sap/purchase-orders/*
                           (typed REST over SAP OData)
```
