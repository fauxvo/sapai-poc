# Corroboration Rules System

## What It Does

After the entity resolver finds a SAP item (e.g., "Line 6" resolves to Item 00060), the corroborator cross-references what SAP returned against what the user originally said. If the SAP data confirms details from the user's message, confidence goes up. If it contradicts them, confidence stays flat or drops.

**Example:**
User says: *"Change the quantity to 49 for the brakes on line 6 of PO 4500005678"*

The resolver finds Item 00060. SAP returns metadata:
- quantity: 49, unit: EA
- description: "BKR-200 Brake Assembly"
- plant: 1000

The corroborator checks:
- Quantity "49" matches SAP qty 49 EA → **match**
- "brakes" found in SAP description "BKR-200 Brake Assembly" → **match**
- User didn't mention price → **unavailable** (skipped)
- User didn't mention plant → **unavailable** (skipped)

Result: resolution confidence rises from 80% → 92%.

---

## Architecture

```
User message
    │
    ▼
┌──────────────┐
│ IntentParser  │  ← extracts fields: { itemIdentifier: "line 6", quantity: 49 }
└──────┬───────┘
       │  ParsedIntent
       ▼
┌──────────────────┐
│ EntityResolver    │  ← resolves "line 6" → Item 00060 (confidence: "high")
│                   │
│  ┌──────────────┐ │
│  │ Corroborator │ │  ← cross-checks SAP metadata vs. parsed fields
│  └──────────────┘ │
└──────┬────────────┘
       │  ResolvedEntity (with corroboration attached)
       ▼
┌──────────────────┐
│ AgentOrchestrator │  ← passes corroboration through to progressItems → SSE → dashboard
└──────────────────┘
```

### Files involved

| File | Role |
|------|------|
| `packages/api/src/services/agent/Corroborator.ts` | The engine. Signal registry + scoring logic. |
| `packages/api/src/services/agent/EntityResolver.ts` | Calls `corroborate()` after successful resolution (~line 195). |
| `packages/shared/src/types/agent.ts` | Type definitions: `CorroborationSignal`, `CorroborationResult`, etc. |
| `packages/dashboard/.../PipelineProgress.tsx` | Renders the corroboration panel in the UI. |

---

## How a Signal Definition Works

Every rule is a `SignalDef` object with 6 fields. Here's the interface:

```typescript
interface SignalDef {
  id: string;       // Unique identifier, e.g. "quantity_match"
  label: string;    // Human label shown in UI, e.g. "Quantity"
  weight: number;   // How much this signal matters (0–1), e.g. 0.25

  // Pull a value from the user's parsed intent. Return null if not available.
  extractUser: (intent: ParsedIntent) => string | null;

  // Pull the comparable value from SAP metadata. Return null if not available.
  extractSap: (meta: Record<string, unknown>) => string | null;

  // Compare the two values. Both are guaranteed non-null when this runs.
  compare: (user: string, sap: string) => 'match' | 'mismatch' | 'partial' | 'unavailable';

  // Human-readable explanation of what happened.
  explanation: (user: string, sap: string, result: CorroborationSignalResult) => string;
}
```

The engine iterates over every signal in `SIGNAL_DEFS`. For each one:

1. Calls `extractUser(intent)` — tries to pull a value from what the user said
2. Calls `extractSap(metadata)` — tries to pull the corresponding value from SAP
3. If either returns `null`, the signal is **unavailable** (skipped in scoring)
4. Otherwise calls `compare(userVal, sapVal)` → `match` / `mismatch` / `partial`
5. Calls `explanation(...)` to generate a human-readable string for the UI

**Key point:** if the user never mentioned a quantity, `extractUser` returns `null` and that signal is simply skipped. It doesn't penalize confidence.

### Update Intents and Original Values

For update intents (e.g. `UPDATE_PO_ITEM`), `extractedFields.quantity` contains the **new** target value (75), not the original (49). The corroborator needs the original to validate the item.

The parser is instructed to capture the original value in `fieldConfidence.<field>.originalValue` when the user mentions it. For example:

- User says: *"change the quantity from 49 to 75"*
- Parser returns: `extractedFields.quantity = 75`, `fieldConfidence.quantity.originalValue = "49"`

The quantity and price signals check `originalValue` first. If the parser didn't capture an original value (user only said "set qty to 75"), the signal is `unavailable` rather than producing a false mismatch.

### Description Matching (3-tier fallback)

The description signal does NOT extract keywords from `itemIdentifier.rawValue` (e.g., "Line 6" → "Line" would be meaningless). Instead it uses a 3-tier fallback:

1. Checks `extractedFields.description` and `extractedFields.material`
2. Parses `fieldConfidence.itemIdentifier.alternatives` for material description hints (e.g., `"Search by material description 'Brakes'"` → extracts `"Brakes"`)
3. **Falls back to the raw user message** — then compares by checking if SAP description keywords appear in the user's text (e.g., SAP returns "BKR-200 Brakes", checks if "Brakes" appears in the user's message)

The raw message fallback makes description matching reliable even when the parser doesn't explicitly capture the keyword. The `corroborate()` function receives the raw input message from the orchestrator pipeline.

---

## Confidence Scoring Formula

```
initialConfidence = resolutionConfidenceToNumber(entity.confidence)
    "exact"    → 0.95
    "high"     → 0.80
    "low"      → 0.40
    "ambiguous"→ 0.30

matchRatio    = (matchWeight + partialWeight * 0.5) / availableWeight
mismatchRatio = mismatchWeight / availableWeight

boost   = (1 - initial) * matchRatio   * 0.6    ← closes 60% of gap upward
penalty = initial       * mismatchRatio * 0.3    ← closes 30% of gap downward

finalConfidence = max(0.05, initial + boost - penalty)
```

- **matchWeight** — sum of weights for signals that fully matched
- **partialWeight** — sum of weights for partial matches (counted at half)
- **mismatchWeight** — sum of weights for signals that mismatched
- **availableWeight** — sum of weights for all signals that had data on both sides
- The `0.6` boost cap prevents overconfidence — even perfect corroboration can only close 60% of the gap to 100%
- The `0.3` penalty factor is intentionally less aggressive than the boost — a mismatch pulls confidence down meaningfully but doesn't crash it
- Floor of 5% ensures confidence never reaches 0

### Worked example — all matches (happy path)

| Signal | Weight | Result |
|--------|--------|--------|
| Quantity (0.25) | match | adds 0.25 to matchWeight |
| Description (0.20) | match | adds 0.20 to matchWeight |
| Price (0.15) | unavailable | skipped |
| Plant (0.10) | unavailable | skipped |
| Unit (0.10) | match | adds 0.10 to matchWeight |

```
availableWeight  = 0.25 + 0.20 + 0.10 = 0.55
matchWeight      = 0.55  (all matched)
mismatchWeight   = 0
matchRatio       = 0.55 / 0.55 = 1.0
mismatchRatio    = 0
initial          = 0.80  ("high" confidence)
boost            = 0.20 * 1.0 * 0.6 = 0.12
penalty          = 0
final            = 0.80 + 0.12 = 0.92 (92%)
```

### Worked example — mismatches pull confidence down

| Signal | Weight | Result |
|--------|--------|--------|
| Quantity (0.25) | match | adds 0.25 to matchWeight |
| Description (0.20) | mismatch | "Copper Piping" vs "Frame-550" |
| Qty/Unit Coherence (0.20) | mismatch | "ft" vs "PC" |
| Price (0.15) | unavailable | skipped |
| Plant (0.10) | unavailable | skipped |
| Unit (0.10) | unavailable | skipped |

```
availableWeight  = 0.25 + 0.20 + 0.20 = 0.65
matchWeight      = 0.25
mismatchWeight   = 0.40
matchRatio       = 0.25 / 0.65 = 0.385
mismatchRatio    = 0.40 / 0.65 = 0.615
initial          = 0.95  ("exact" confidence)
boost            = 0.05 * 0.385 * 0.6 = 0.012
penalty          = 0.95 * 0.615 * 0.3 = 0.175
final            = 0.95 + 0.012 - 0.175 = 0.787 (79%)
```

The description mismatch and unit coherence mismatch pull confidence from 95% down to 79%, clearly flagging that this resolution needs investigation.

---

## Current Signals

| ID | Label | Weight | What it compares |
|----|-------|--------|-----------------|
| `quantity_match` | Quantity | 0.25 | Numeric comparison of user qty vs SAP qty |
| `description_match` | Description | 0.20 | Keyword substring matching against SAP description + material |
| `quantity_unit_coherence` | Qty/Unit Coherence | 0.20 | Detects dimensional unit / count unit mismatches |
| `price_match` | Price | 0.15 | Numeric comparison of user price vs SAP net price |
| `plant_match` | Plant | 0.10 | Exact string match (case-insensitive) |
| `unit_match` | Unit | 0.10 | Exact string match (case-insensitive) |

### Qty/Unit Coherence Signal

This signal catches a subtle but important ambiguity: when the user mentions a **dimensional unit** (ft, in, mm, kg, etc.) but the SAP item is tracked in **count units** (PC, EA, etc.), the "quantity change" might actually be a **product specification change**.

Example: *"Increase from 35 to 75ft"* where SAP item has unit "PC"
- Does the user want 75 pieces? Or 75-foot lengths (a different product)?
- A 4" board vs a 5" board requires a new SKU — you can't just "add more"

The signal extracts unit mentions from `fieldConfidence.quantity.rawValue` and flags a `mismatch` when:
- User mentions a dimensional unit (ft, in, mm, m, kg, lb, etc.)
- SAP item uses a count unit (PC, EA, ST, etc.)

This produces a visible warning in the corroboration panel: *"User specified 'ft' but SAP item is measured in 'PC' — this may indicate a product specification change rather than a quantity change. Needs confirmation."*

---

## How to Add a New Rule

Add an object to the `SIGNAL_DEFS` array in `Corroborator.ts`. That's it. No other files need to change.

### Template

```typescript
{
  id: 'your_signal_id',
  label: 'Your Label',
  weight: 0.15,  // how much it matters relative to others

  extractUser: (intent) => {
    // Pull from intent.extractedFields or intent.fieldConfidence
    const val = intent.extractedFields.yourField;
    return val ? String(val) : null;
  },

  extractSap: (meta) => {
    // Pull from the SAP item metadata object
    const val = meta.yourSapField;
    return val ? String(val) : null;
  },

  compare: (user, sap) => {
    // Return 'match', 'mismatch', or 'partial'
    return user.toLowerCase() === sap.toLowerCase() ? 'match' : 'mismatch';
  },

  explanation: (user, sap, result) => {
    return result === 'match'
      ? `Your field "${user}" matches SAP value ${sap}`
      : `Your field "${user}" does not match SAP value ${sap}`;
  },
},
```

### Concrete example: Delivery Date signal

```typescript
{
  id: 'delivery_date_match',
  label: 'Delivery Date',
  weight: 0.15,

  extractUser: (intent) => {
    const date = intent.extractedFields.deliveryDate;
    return date ? String(date) : null;
  },

  extractSap: (meta) => {
    const date = meta.deliveryDate;
    return date ? String(date) : null;
  },

  compare: (user, sap) => {
    // Normalize both to YYYY-MM-DD for comparison
    const userDate = new Date(user).toISOString().slice(0, 10);
    const sapDate = new Date(sap).toISOString().slice(0, 10);
    if (userDate === sapDate) return 'match';
    // Within 7 days = partial
    const diff = Math.abs(
      new Date(userDate).getTime() - new Date(sapDate).getTime()
    );
    return diff <= 7 * 86400000 ? 'partial' : 'mismatch';
  },

  explanation: (user, sap, result) => {
    if (result === 'match') return `Delivery date "${user}" matches SAP date ${sap}`;
    if (result === 'partial') return `Delivery date "${user}" is close to SAP date ${sap}`;
    return `Delivery date "${user}" does not match SAP date ${sap}`;
  },
},
```

### Concrete example: Supplier/Vendor validation

```typescript
{
  id: 'supplier_match',
  label: 'Supplier',
  weight: 0.20,

  extractUser: (intent) => {
    const supplier = intent.extractedFields.supplier
      ?? intent.extractedFields.vendor;
    return supplier ? String(supplier) : null;
  },

  extractSap: (meta) => {
    const supplier = meta.supplier ?? meta.vendorName;
    return supplier ? String(supplier) : null;
  },

  compare: (user, sap) => {
    if (user.toLowerCase() === sap.toLowerCase()) return 'match';
    // Fuzzy: check if user's text appears anywhere in SAP supplier name
    if (sap.toLowerCase().includes(user.toLowerCase())) return 'partial';
    return 'mismatch';
  },

  explanation: (user, sap, result) => {
    if (result === 'match') return `Supplier "${user}" matches SAP supplier "${sap}"`;
    if (result === 'partial') return `"${user}" found within SAP supplier "${sap}"`;
    return `Supplier "${user}" not found in SAP supplier "${sap}"`;
  },
},
```

---

## Data Available to Rules

### From `intent` (what the user said)

The `ParsedIntent` object gives you:

- **`intent.extractedFields`** — key-value pairs the AI extracted from the user's message. Common fields:
  - `poNumber`, `itemIdentifier`, `quantity`, `newQuantity`, `deliveryDate`
  - `plant`, `storageLocation`, `material`, `description`
  - `currency`, `netPrice`, `unit`, `orderQuantity`, `purchaseOrderQuantityUnit`

- **`intent.fieldConfidence`** — per-field parsing confidence. Each entry has:
  - `.confidence` (0–1 float)
  - `.rawValue` (exact text the user wrote, e.g. "line 6")
  - `.interpretation` (what the AI thinks it means, e.g. "PO item number 6")
  - `.alternatives` (other possible interpretations)
  - `.originalValue` (for update intents: the current value the user mentioned, e.g. "49" when user said "from 49 to 75")

### From `meta` (what SAP returned)

The SAP metadata object comes from `EntityResolver.itemMetadata()` and contains:

- `itemNumber`, `description`, `material`
- `quantity`, `unit`, `netPrice`, `currency`
- `plant`
- Plus any additional fields from the SAP OData response

---

## Comparison Helpers

Two helpers are already available in `Corroborator.ts`:

```typescript
// Strips non-numeric chars, compares as floats
numericEqual("49 units", "49 EA")  // → true

// Case-insensitive substring check
substringMatch("brake", "BKR-200 Brake Assembly")  // → true
```

You can add more helpers above `SIGNAL_DEFS` as needed. They're just regular functions.

---

## Weight Guidelines

Weights don't need to sum to 1.0 — they're relative to each other. The scoring formula only uses the weights of signals that had data available.

Rough guidelines:
- **0.25–0.30** — High-value identifiers (quantity, description) that strongly confirm the right item
- **0.15–0.20** — Medium-value attributes (price, supplier, dates)
- **0.05–0.10** — Low-value or frequently unavailable attributes (plant, unit, storage location)

If you add a signal with weight 0.30, it will naturally have more influence than a 0.10 signal when both are available.

---

## What the Dashboard Shows

The `CorroborationPanel` in the ItemResolutionCard shows:

1. **Summary bar** — "X/Y signals matched" + confidence evolution (e.g., 80% → 92%)
2. **Signal rows** (expandable) — each signal with:
   - Result icon (green check, red X, amber ~, gray dash)
   - Label + weight
   - Side-by-side comparison: what user said vs. what SAP returned
3. **Unavailable signals** grouped at the bottom under "Insufficient data"

No dashboard changes are needed when you add a new signal — the UI renders whatever signals the API returns.
