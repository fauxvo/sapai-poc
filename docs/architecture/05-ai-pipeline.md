# 5. AI Pipeline

## Overview

The AI pipeline translates natural language into validated SAP API calls through 7 sequential stages. Claude (Anthropic) is used only for intent classification and field extraction — it never calls SAP directly. All SAP operations are deterministic, hardcoded, and enforced by whitelists.

```
User: "Change the quantity of forks on PO 4500000001 to 44"
  │
  ▼
┌─────────────────────────────────────────────────────┐
│ Stage 1: DECOMPOSING (optional)                     │
│   Heuristic check → skip if simple                  │
│   If complex: LLM extracts structured quantities    │
├─────────────────────────────────────────────────────┤
│ Stage 2: PARSING                                    │
│   LLM classifies intent → UPDATE_PO_ITEM           │
│   Extracts fields: poNumber, itemIdentifier, qty    │
├─────────────────────────────────────────────────────┤
│ Stage 3: VALIDATING                                 │
│   Checks required fields present                    │
│   Checks confidence ≥ threshold (0.6)              │
├─────────────────────────────────────────────────────┤
│ Stage 4: RESOLVING                                  │
│   PO lookup → SAP GET /purchase-orders/4500000001   │
│   Fuzzy item match: "forks" → item 00010            │
│   Corroboration: cross-ref SAP data vs user claims  │
├─────────────────────────────────────────────────────┤
│ Stage 5: GUARDING                                   │
│   26 business rules evaluated                       │
│   Block or warn on violations                       │
├─────────────────────────────────────────────────────┤
│ Stage 6: PLANNING                                   │
│   Build execution plan with API calls               │
│   Consolidate batch operations                      │
│   Determine if approval required                    │
├─────────────────────────────────────────────────────┤
│ Stage 7: EXECUTING                                  │
│   Field whitelist enforcement                       │
│   PATCH /purchase-orders/4500000001/items/00010     │
│   → { quantity: 44 }                                │
└─────────────────────────────────────────────────────┘
```

## Run Modes

### Auto Mode (default)
Pipeline executes all 7 stages in the background. Client subscribes to SSE for real-time updates. Pauses at `awaiting_approval` if the plan requires it (creates/deletes).

### Step Mode
Pipeline pauses after each stage as `paused_at_<stageName>`. Client calls `POST /runs/:id/continue` to advance to the next stage. Useful for debugging and auditing.

## Run State Machine

```
                    ┌──────────────┐
                    │   running    │
                    └──────┬───────┘
                           │
              ┌────────────┼────────────┐
              ▼            ▼            ▼
    ┌─────────────┐ ┌───────────┐ ┌──────────────────┐
    │  completed  │ │  failed   │ │ paused_at_<stage> │ (step mode)
    └─────────────┘ └─────┬─────┘ └────────┬─────────┘
                          │                │
                     retry │          continue│
                          ▼                ▼
                    ┌──────────────┐  ┌──────────────┐
                    │   running    │  │   running    │
                    └──────────────┘  └──────────────┘

              ┌──────────────────────┐
              │  awaiting_approval   │ (plan requires confirmation)
              └──────────┬──────────┘
                    ┌────┴────┐
                approve    reject
                    ▼         ▼
              ┌──────────┐ ┌───────────┐
              │ running  │ │ completed │ (executing skipped)
              └──────────┘ └───────────┘
```

---

## Stage 1: Decomposing

**File**: `src/services/agent/MessageDecomposer.ts`

**Purpose**: Pre-process complex messages (emails, multi-item changes, relative quantities) into structured specifications before intent parsing.

### Heuristic Skip (`shouldDecompose()`)
A fast heuristic runs first — no LLM call. Decomposition is triggered when the message has:
- 4+ numbers
- Temporal language ("last week", "previous order")
- Relative change verbs ("increase", "reduce by")
- Percentages
- Multi-line item references

If the message is simple (e.g., "Change quantity to 44 on PO 4500000001"), this stage is skipped entirely.

### LLM Call (when triggered)
- Model: configured `ANTHROPIC_MODEL`
- Forced tool use: `tool_choice: { type: 'tool', name: 'decompose_message' }`
- Extracts: `specifications[]` (field changes with `changeType`: absolute/relative/percentage), `quantities[]` (with roles: original/delivered/target/remaining/adjustment), `mathCheck`, `warnings[]`, `normalizedMessage`

The `normalizedMessage` replaces the original user message for subsequent stages.

---

## Stage 2: Parsing

**File**: `src/services/agent/IntentParser.ts`

**Purpose**: Classify the user message into one or more structured intents with extracted field values.

### LLM Call
- Model: configured `ANTHROPIC_MODEL`
- Forced tool use: `tool_choice: { type: 'tool', name: 'parse_sap_intent' }`
- System prompt: 14 rules governing extraction behavior (built from intent registry)
- Context: last 20 conversation messages + active entities (PO numbers, items from prior turns)

### System Prompt Rules (key ones)
1. Extract ALL intents from a single message
2. Use `fieldConfidence` for uncertain extractions
3. Normalize SAP codes (payment terms, incoterms)
4. Dates always assume current year
5. Price changes are FORBIDDEN (rule 12)
6. Handle forwarded emails (rule 13)

### Output
```typescript
{
  intents: [{
    intentId: "UPDATE_PO_ITEM",
    confidence: 0.92,
    extractedFields: {
      poNumber: "4500000001",
      itemIdentifier: "forks",
      quantity: 44
    },
    fieldConfidence: {
      quantity: { rawValue: "44", confidence: 0.95, interpretation: "absolute quantity" }
    },
    missingRequiredFields: [],
    ambiguousFields: []
  }],
  unhandledContent: null
}
```

---

## Stage 3: Validating

**File**: `src/services/agent/Validator.ts`

**Purpose**: Verify all required fields are present and confidence meets the threshold.

### Checks
1. Required fields from intent definition are present in `extractedFields`
2. Any `missingRequiredFields` flagged by the LLM are merged in
3. Intent confidence ≥ `AGENT_CONFIDENCE_THRESHOLD` (default: 0.6)

If validation fails, the pipeline returns a **clarification request** to the user (not an error).

---

## Stage 4: Resolving

**File**: `src/services/agent/EntityResolver.ts`

**Purpose**: Translate extracted field values into verified SAP entity references. Makes real API calls to SAP.

### Resolution Strategies (per field)

#### `po_lookup` (for `poNumber`)
- Fetches the PO via `PurchaseOrderService.getById()`
- Returns full PO header + items (cached for item resolution)
- Builds `POHeaderSummary` with supplier, company code, item count, etc.

#### `reference_lookup` (for `paymentTerms`, `incotermsClassification`)
4-tier matching against local reference datasets (no SAP call):
1. **Exact key match** — case-insensitive (e.g., `"NT30"` → `NT30`)
2. **Net-days extraction** — for payment terms: `"Net 30"` → `NT30`
3. **Description substring** — `"30 days net"` → matches `NT30`'s description
4. **Fuzzy Levenshtein** — threshold 0.75 (e.g., `"NT3O"` → `NT30`)

#### `fuzzy_lookup` (for `itemIdentifier`)
Multi-strategy resolution for natural language item references:

**Numeric path** (e.g., "item 6", "line 6", "#6"):
1. **Padded**: `6` → `00006` (direct match)
2. **Raw**: `6` → `6` in raw items
3. **SAP positional**: `6` → `00060` (6 × 10, SAP's default numbering)
4. **Nth positional**: 6th item in the list

**Text path** (e.g., "forks", "the stainless steel screws"):
1. Exact text match on `purchaseOrderItemText` or `material`
2. Substring match (description contains search term)
3. Fuzzy Levenshtein match (threshold 0.6)

Falls back to direct SAP API lookup if no cached match.

### Corroboration (`Corroborator.ts`)

After resolving an entity, corroboration cross-references the SAP data against the user's original claims using 7 weighted signals:

| Signal | Weight | What it checks |
|--------|--------|----------------|
| `quantity_match` | 0.25 | User's `originalValue` vs SAP quantity |
| `description_match` | 0.20 | Keyword overlap between user text and SAP description |
| `price_match` | 0.15 | User's price reference vs SAP net price |
| `delivery_date_match` | 0.15 | User's date vs SAP schedule line date |
| `quantity_unit_coherence` | 0.20 | Dimensional unit mismatch detection (e.g., "ft" vs "EA") |
| `plant_match` | 0.10 | User's plant vs SAP plant |
| `unit_match` | 0.10 | User's unit vs SAP unit |

Output: `finalConfidence` = initial confidence ± boost/penalty from signal matches/mismatches.

### API Call Tracing

Every SAP API call during resolution is traced as:
```typescript
{ method: "GET", path: "/sap/purchase-orders/4500000001", status: 200, detail: "...", durationMs: 234 }
```

These traces are displayed in the dashboard's `ApiTraceLog` component.

---

## Stage 5: Guarding

**File**: `src/services/agent/SecurityGuardrailsEngine.ts`

**Purpose**: Evaluate 26 business rules against the resolved intents. Block unsafe operations, warn on risky ones.

### Guardrail Rules

| Rule ID | Severity | Description |
|---------|----------|-------------|
| `NEGATIVE_QUANTITY` | block | Quantity < 0 |
| `ZERO_QUANTITY` | block | Quantity = 0 |
| `EXCESSIVE_QUANTITY` | block | Quantity > 999,999 |
| `QUANTITY_SPIKE` | warn | > 10× current SAP quantity |
| `QUANTITY_CLIFF` | warn | < 10% of current SAP quantity |
| `PRICE_MODIFICATION_BLOCKED` | block | Price fields are forbidden |
| `RESTRICTED_FIELD_EXTRACTED` | block | Forbidden field in extracted fields |
| `NEGATIVE_PRICE` | block | Price < 0 |
| `DELETED_PO_MODIFICATION` | block | Modifying a soft-deleted PO |
| `RELEASED_PO_WARNING` | warn | Modifying a released PO |
| `LAST_ITEM_DELETE` | warn | Deleting the last item on a PO |
| `SUPPLIER_CHANGE` | warn | Changing supplier |
| `CURRENCY_CHANGE_BLOCKED` | block | Changing document currency |
| `DELETE_PO_SAFETY` | warn | Deleting an entire PO |
| `DELIVERED_ITEM_MODIFICATION` | warn | Modifying a fully-delivered item |
| `INVOICED_ITEM_MODIFICATION` | warn | Modifying a finally-invoiced item |
| `PAST_DELIVERY_DATE` | warn | Delivery date in the past |
| `DELETED_ITEM_MODIFICATION` | block | Modifying a soft-deleted item |
| `LOW_CONFIDENCE_ENTITY` | warn | Entity resolution confidence is low/ambiguous |
| `UNIT_COHERENCE_MISMATCH` | warn | Dimensional vs count unit mismatch |
| `CORROBORATION_FAILURE` | block | Corroboration score below threshold |
| `INVALID_PAYMENT_TERMS` | block | Payment terms code not in reference data |
| `INVALID_INCOTERMS` | block | Incoterms code not in reference data |
| `INVALID_INCOTERMS_VERSION` | warn | Incoterms version validation |
| `INVALID_INCOTERMS_LOCATION1` | warn | Location1 validation |
| `INVALID_INCOTERMS_LOCATION2` | warn | Location2 validation |

**Severity levels**:
- `block` — halts the pipeline, returns violations to user
- `warn` — flags the issue but continues
- `info` — informational only

---

## Stage 6: Planning

**File**: `src/services/agent/PlanBuilder.ts`

**Purpose**: Convert resolved intents into a concrete `ExecutionPlan` with API calls.

### Logic
1. **Sort intents** by operation type: reads (0) → creates (1) → updates (2) → deletes (3)
2. **Build API path** from intent template + extracted fields (e.g., `/sap/purchase-orders/{poNumber}/items/{itemId}`)
3. **Build request body** from non-path, non-restricted fields
4. **Inject metadata** — for `UPDATE_PO_ITEM` with `deliveryDate`, injects `scheduleLineNumber` from resolution metadata
5. **Consolidate batch operations**:
   - Multiple `DELETE_PO_ITEM` on same PO → single `BATCH_DELETE_PO_ITEMS`
   - Multiple `UPDATE_PO_ITEM` on same PO (without deliveryDate) → single `BATCH_UPDATE_PO_ITEMS`
6. **Determine approval requirement**:
   - `never` — reads, no approval needed
   - `write_only` — updates, auto-approved in auto mode
   - `always` — creates/deletes, always requires explicit approval

### Output
```typescript
{
  planId: "plan_abc123",
  requiresApproval: true,
  summary: "Delete items 00010, 00020 from PO 4500000001",
  actions: [{
    intentId: "BATCH_DELETE_PO_ITEMS",
    method: "POST",
    path: "/sap/purchase-orders/4500000001/items/batch-delete",
    body: { items: ["00010", "00020"] },
    description: "Batch delete 2 items"
  }]
}
```

---

## Stage 7: Executing

**File**: `src/services/agent/Executor.ts`

**Purpose**: Execute the planned API calls against SAP. Last line of defense with field whitelist enforcement.

### Field Whitelist (hardcoded)

| Intent | Allowed Fields |
|--------|----------------|
| `UPDATE_PO_ITEM` | `quantity`, `plant`, `description`, `deliveryDate`, `scheduleLineNumber` |
| `UPDATE_PO_HEADER` | `supplier`, `paymentTerms`, `purchasingGroup`, `documentCurrency`, `incotermsClassification`, `incotermsLocation1`, `incotermsVersion`, `incotermsLocation2` |
| `BATCH_UPDATE_PO_ITEMS` | `items` (per-item: `itemNumber`, `quantity`, `plant`, `description`) |
| `BATCH_DELETE_PO_ITEMS` | `items` |

Any field NOT in the whitelist is silently stripped and logged as a security audit event.

### Execution Behavior
- Executes actions sequentially
- **Fail-fast for writes**: after any write failure, remaining writes are skipped
- For `UPDATE_PO_ITEM` with `deliveryDate`: makes two SAP calls — item update, then schedule line update
- Partial success is tracked per action

### Supported Intents (20 total)

| Intent | SAP Operation |
|--------|--------------|
| `GET_PURCHASE_ORDER` | GET single PO |
| `LIST_PURCHASE_ORDERS` | GET PO list with filters |
| `CREATE_PURCHASE_ORDER` | POST deep insert |
| `UPDATE_PO_HEADER` | PATCH header (read-before-update) |
| `UPDATE_PO_ITEM` | PATCH item + optional schedule line |
| `ADD_PO_ITEM` | POST item to existing PO |
| `DELETE_PURCHASE_ORDER` | DELETE PO (soft) |
| `DELETE_PO_ITEM` | DELETE item (soft) |
| `BATCH_DELETE_PO_ITEMS` | POST batch-delete |
| `BATCH_UPDATE_PO_ITEMS` | POST batch-update |
| `GET_PO_ITEMS` | GET all items |
| `GET_PO_ITEM` | GET single item |
| `LIST_PAYMENT_TERMS` | Static data (no SAP call) |
| `LIST_INCOTERMS` | Static data (no SAP call) |
| `GET_PO_NOTES` | GET notes |
| `UPDATE_PO_NOTE` | PATCH note |
| `CREATE_PO_NOTE` | POST note |
| `DELETE_PO_NOTE` | DELETE note |

---

## Intent Registry

**File**: `src/services/agent/intents/registry.ts`

Each intent defines:
- `id`, `name`, `description`, `category` (read/create/update/delete)
- `confirmation` policy: `never` | `write_only` | `always`
- `method` (GET/POST/PATCH/DELETE) and `pathTemplate`
- `fields[]`: name, type, required flag, `resolutionStrategy`, restricted flag, `sapFieldName`
- `examples[]`: example user prompts

### Full Intent List

| ID | Name | Category | Confirmation |
|----|------|----------|-------------|
| `GET_PURCHASE_ORDER` | View Purchase Order | read | never |
| `LIST_PURCHASE_ORDERS` | List Purchase Orders | read | never |
| `CREATE_PURCHASE_ORDER` | Create Purchase Order | create | always |
| `UPDATE_PO_HEADER` | Update PO Header | update | write_only |
| `UPDATE_PO_ITEM` | Update Line Item | update | write_only |
| `ADD_PO_ITEM` | Add Line Item | create | always |
| `DELETE_PURCHASE_ORDER` | Delete Purchase Order | delete | always |
| `DELETE_PO_ITEM` | Delete Line Item | delete | always |
| `GET_PO_ITEMS` | View All Line Items | read | never |
| `GET_PO_ITEM` | View Line Item | read | never |
| `LIST_PAYMENT_TERMS` | List Payment Terms | read | never |
| `LIST_INCOTERMS` | List Incoterms | read | never |
| `GET_PO_NOTES` | View PO Notes | read | never |
| `UPDATE_PO_NOTE` | Update PO Note | update | write_only |
| `CREATE_PO_NOTE` | Create PO Note | create | always |
| `DELETE_PO_NOTE` | Delete PO Note | delete | always |

### Field Resolution Strategies

| Strategy | Used For | How It Works |
|----------|----------|-------------|
| `po_lookup` | `poNumber` | GET the PO from SAP, verify it exists |
| `reference_lookup` | `paymentTerms`, `incotermsClassification` | 4-tier matching against local datasets |
| `fuzzy_lookup` | `itemIdentifier` | Numeric + text multi-strategy matching against PO items |
| (none) | All other fields | Used as-is from LLM extraction |

---

## Safety Architecture

The pipeline has **5 layers of safety** between user input and SAP writes:

1. **LLM-side**: System prompt forbids price changes, enforces field schemas via forced tool use
2. **Validation**: Required field checks + confidence threshold
3. **Entity Resolution + Corroboration**: Verifies entities exist in SAP and cross-references user claims
4. **Security Guardrails**: 26 business rules with block/warn severity
5. **Field Whitelist**: Hardcoded `WRITABLE_FIELDS` map strips any unauthorized field before SAP call

The LLM **never** has direct access to SAP. It only produces structured intent data. All API calls are made by deterministic code paths in the Executor.

---

## SSE Streaming

**File**: `src/routes/agent/runs.ts` (GET `/runs/:id/stream`)

Uses Hono's `streamSSE()` with a process-level `EventEmitter` (`RunEventBus`).

### Event Types

| Event | Payload | When |
|-------|---------|------|
| `snapshot` | Full `RunWithStages` | On connect, on completion |
| `stage` | `PipelineStageRecord` | Each stage update |
| `complete` | `{ runId }` | Pipeline finished |
| `ping` | `{}` | Every 1 second (keepalive) |

Max connection: 10 minutes. Multiple concurrent clients supported per run.

---

## Orchestrator (`src/services/agent/AgentOrchestrator.ts`)

The central coordinator. Dependencies injected via `OrchestratorDeps` interface (fully testable):
- `IntentParser`, `EntityResolver`, `Validator`, `PlanBuilder`, `Executor`
- `SecurityGuardrailsEngine`, `MessageDecomposer`, `Corroborator`
- `PipelineRunStore`, `PlanStore`, `ConversationStore`, `AuditLogger`
- `RunEventBus`

Module-level singleton created once via `orchestrator-instance.ts`.

### Key Methods
- `startRun(message, mode, userId)` — creates run + conversation, executes pipeline
- `continueRun(runId)` — advances paused run to next stage
- `retryRun(runId)` — re-executes from failed stage
- `approveRun(runId)` — proceeds to executing stage
- `processMessage(message, conversationId)` — legacy single-call pipeline

---

## Audit Logging

**File**: `src/services/agent/AuditLogger.ts`

Every pipeline phase is logged to the `audit_log` table with:
- `phase`: parse, validate, resolve, plan, approve, execute, error
- `input`/`output`: JSON snapshots
- `durationMs`, `inputTokens`, `outputTokens`, `estimatedCost`
- `userId`, `conversationId`, `runId`
