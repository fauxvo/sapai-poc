# 6. Dashboard

## Overview

The dashboard is a React 19 application built with Vite 6, TanStack Router (file-based routing), TanStack React Query v5, and Tailwind CSS v4. It provides a pipeline-run-centric interface for interacting with the AI pipeline and viewing SAP data.

## Tech Stack

| Technology | Purpose |
|-----------|---------|
| React 19 | UI framework |
| Vite 6 | Build tool + dev server |
| TanStack Router | File-based routing with code-gen |
| TanStack React Query v5 | Server state management + polling |
| Tailwind CSS v4 | Styling (Vite plugin, no config file) |
| Clerk React | Optional authentication |
| Vitest + Testing Library | Testing |

## Routing

```
/                      → Dashboard home (placeholder)
/agent                 → Layout wrapper (transparent Outlet)
  /agent/              → RunList — create + list pipeline runs
  /agent/run/$id       → RunDetail — single run with live pipeline progress
  /agent/intents       → IntentsCatalog — browse all supported intents
  /agent/history       → AuditLog — audit trail viewer
```

Navigation bar (persistent): Dashboard, Pipeline Runs, Actions, Audit Log, API Docs (external link).

## Dev Server

Vite proxies `/api` and `/sap` requests to `http://localhost:3000` (the API server) during development.

## Authentication

Clerk integration is optional — activated when `VITE_CLERK_PUBLISHABLE_KEY` is set. When absent, auth is skipped and no tokens are sent. The `useAuthToken()` hook returns an async token function (or `undefined` when Clerk is not configured).

## API Client (`src/lib/api-client.ts`)

```typescript
apiRequest<T>(url, options?) → Promise<T>
```
- Prepends `VITE_API_BASE_URL` (empty by default, Vite proxy handles routing)
- Attaches `Authorization: Bearer <token>` when available
- Unwraps the `{ success, data }` envelope — returns `data` directly
- Throws on non-JSON or `success: false` responses

## Pages

### RunList (`/agent/`)

The primary landing page. Features:
- **New run form**: optional name input, natural language message textarea, Auto/Step mode toggle, "Start Run" button
- **Smart email paste**: detects `Subject:`, `From:`, `To:` headers in pasted text, auto-fills run name from Subject, strips headers from message body
- **Run history table**: status badge, name/input preview, mode badge, duration, created date, delete button
- Click any row → navigate to run detail

### RunDetail (`/agent/run/$id`)

Full detail view for a single pipeline run. Features:
- **Inline editable name** (click to edit, Save/Cancel)
- **Run metadata**: status badge, mode badge, run ID, input message, timestamps, duration
- **PipelineProgress component**: live stage tracker (see below)
- **Stage-gated action panels**:
  - `paused_at_*` → "Continue to Next Stage" button
  - `awaiting_approval` → `ExecutionPlanCard` with Approve/Reject
  - `failed` → error display + "Retry Failed Stage"
  - `completed` → result JSON viewer
- **SSE streaming**: activates `useRunStream` when status is `running`

### IntentsCatalog (`/agent/intents`)

Grid of expandable intent cards fetched from `GET /api/agent/intents`. Features:
- **Category filter tabs**: All / Read / Create / Update / Delete (with counts)
- **Each IntentCard**: name, category badge, HTTP method badge, description, API endpoint, confirmation policy, required/optional field tables, example prompts, intent ID

### AuditLog (`/agent/history`)

Table of audit log entries. Features:
- **Phase filter buttons**: All / parse / validate / resolve / plan / approve / execute / error
- **Expandable rows** with phase-specific detail renderers:
  - `parse` → detected intents with confidence %, extracted fields
  - `execute` → HTTP method/path/status badge, request body, response
  - `approve` → Approved/Rejected badge + plan ID
  - `error` → error message, failing intent
  - All others → raw JSON input/output side-by-side
- Toggle between formatted and raw JSON views

## PipelineProgress Component

**File**: `src/features/agent/components/PipelineProgress.tsx` (~2,200 lines)

The centerpiece component — renders the live pipeline stage tracker. Entirely presentation-only (receives all data as props, no hooks inside).

### Stage Display

Seven stages in order, each rendered as a row:
1. `decomposing` — Decomposing message
2. `parsing` — Parsing intent
3. `validating` — Validating
4. `resolving` — Resolving entities
5. `guarding` — Checking rules
6. `planning` — Building plan
7. `executing` — Executing

Each row shows:
- Status icon: spinner (running), green check (completed), red X (failed), gray dot (pending)
- Stage label (color-coded by status)
- Detail text
- Token/cost info for LLM stages: `↳ 1,234 in · 567 out · claude-3-5-haiku · $0.0023`

### Rich Sub-Components

Progress items within each stage are dispatched by `entityType`:

| entityType | Component | What It Shows |
|------------|-----------|--------------|
| `parsedFields` | `ParsedFieldsTable` | AI-extracted fields: Field / Value / Confidence % with expandable alternatives. Amber scheme. |
| `validationField` | `ValidationTable` | Requirement checks grouped by intent: required/optional labels, checkmarks, confidence bars. Indigo scheme. |
| `apiTrace` | `ApiTraceLog` | SAP API call log: method badge, path, status (success/miss/error), duration. Collapsible. |
| `purchaseOrder` | `POValidationCard` | PO verification: supplier, company, type, currency, org, group, payment terms, item count. Green on success, `PoNotFoundCard` on failure with plain-English error. |
| `purchaseOrderItem` | `ItemResolutionCard` | Three-tier display: (1) raw value → resolved item + description, (2) corroboration panel with confidence evolution (initial → final %) + individual signal rows, (3) SAP item data. |
| `paymentTerm` / `incoterm` | `ReferenceResolutionCard` | Lookup result: original value → resolved code — description. Shows current SAP value for context. |
| `decomposedSpec` | `DecomposedSpecCard` | Change specification: field / change (old → new) / type / confidence. Cyan scheme. |
| `quantityAnalysis` | `QuantityAnalysisCard` | Quantity pills: original, delivered, target, remaining, adjustment. Math check summary. |
| `decomposerWarning` | `DecomposerWarning` | Amber warning banner. |
| `guardCheck` | `GuardChecksTable` | All business rules evaluated: pass/fail, severity, description. Collapsible. |
| `guardViolation` | `GuardViolationCard` | Violation card: severity (block=red, warn=amber, info=blue), rule ID, description, current/SAP values, suggested fix. |
| `guardSummary` | `GuardSummaryCard` | Green "all rules passed" banner. |

### Confidence Visualization

Used throughout the pipeline display:
- Color-coded: ≥90% emerald, ≥70% blue, ≥50% amber, <50% red
- Mini progress bar + percentage badge

## ExecutionPlanCard

Shown when `run.status === 'awaiting_approval'`. Displays:
- Amber header: "Plan requires approval" + summary text
- List of `ActionCard` components: intent badge, HTTP method badge, endpoint path, description, field changes (from → to), body fields, risk tags
- Approve & Execute / Reject buttons

## SSE Streaming (`useRunStream` hook)

**File**: `src/features/agent/hooks/useRunStream.ts`

Connects to `GET /api/agent/runs/:id/stream` using raw `fetch()` (not `EventSource`, to support auth headers).

- Manually reads `ReadableStream` and parses SSE `event:` / `data:` lines
- On `stage`, `progress`, or `complete` events: invalidates React Query caches for `['run', id]` and `['runs']`
- Uses `AbortController` for cleanup
- Falls back gracefully to polling via `useRun` if SSE fails

## State Management

No global state store. All server state managed by TanStack React Query:

| Query Key | Poll Interval | Data |
|-----------|--------------|------|
| `['runs', filters]` | 2s (active runs) / 10s (idle) | Run list |
| `['run', id]` | 1s (running) | Single run + stages |
| `['intents']` | 5min stale time | Intent definitions |
| `['auditHistory', params]` | — | Audit log entries |
| `['sap-health']` | 60s (connected) / 15s (degraded) | SAP connectivity |

Local UI state via `useState` for form inputs, expand/collapse toggles, modals.

## SAP Health Indicator

`SapStatusIndicator` in the nav bar, powered by `useSapHealth` hook:
- Polls `GET /sap/health` with adaptive intervals
- Pauses polling when browser tab is hidden
- Shows animated pulse for connected state

## Component Hierarchy

```
App
└── ClerkProvider? (optional)
    └── QueryClientProvider
        └── RouterProvider
            └── __root__ (nav + SapStatusIndicator)
                ├── / → placeholder
                └── /agent → Outlet
                    ├── /agent/ → RunList
                    ├── /agent/run/$id → RunDetail
                    │   ├── PipelineProgress
                    │   │   ├── ParsedFieldsTable
                    │   │   ├── ValidationTable
                    │   │   ├── ApiTraceLog
                    │   │   ├── POValidationCard
                    │   │   ├── ItemResolutionCard
                    │   │   │   └── CorroborationPanel
                    │   │   ├── ReferenceResolutionCard
                    │   │   ├── DecomposedSpecCard
                    │   │   ├── QuantityAnalysisCard
                    │   │   ├── GuardChecksTable
                    │   │   ├── GuardViolationCard
                    │   │   └── GuardSummaryCard
                    │   ├── ExecutionPlanCard
                    │   │   └── ActionCard
                    │   └── ConfirmModal
                    ├── /agent/intents → IntentsCatalog
                    │   └── IntentCard
                    └── /agent/history → AuditLog
                        └── AuditRow (phase-specific renderers)
```
