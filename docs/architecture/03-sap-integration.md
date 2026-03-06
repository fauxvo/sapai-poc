# 3. SAP Integration

## How the API Connects to SAP

SAPAI-POC uses the **SAP Cloud SDK** to communicate with SAP S/4HANA via OData v2. The flow:

```
Hono Route → Service Class → SAP Cloud SDK → OData HTTP Request → SAP S/4HANA
```

### OData Client Generation

SAP exposes APIs as OData services described by EDMX metadata documents. The SAP Cloud SDK generator reads these specs and produces typed TypeScript clients.

**Source specs** (`packages/api/service-specs/`):
- `API_PURCHASEORDER_PROCESS_SRV.edmx` → Purchase Order service
- `API_SALES_ORDER_SRV.edmx` → Sales Order service (generated but not yet used)

**Generated output** (`packages/api/src/generated/`):
- `purchase-order-service/` — typed entities, API classes, batch/changeset helpers
- `sales-order-service/` — generated but no active service layer

**Generation command**: `bun run generate` (configured in `options-per-service.json`)

### SAP Destination (`src/config/destination.ts`)

A singleton `HttpDestination` configured with:
- `url`: `SAP_BASE_URL` (e.g., `https://sap-host:44300`)
- `authentication`: `BasicAuthentication`
- `username` / `password`: from env
- `sapClient`: from `SAP_CLIENT`

The OData service path is: `/sap/opu/odata/sap/API_PURCHASEORDER_PROCESS_SRV`

## Service Layer Architecture

### BaseService (`src/services/base/BaseService.ts`)

All SAP service classes extend `BaseService`, which provides:

```typescript
abstract class BaseService {
  protected destination: HttpDestination;

  // Wraps any SAP SDK call with error handling
  protected async execute<T>(fn: () => Promise<T>): Promise<ServiceResult<T>> {
    try {
      const data = await fn();
      return ok(data);
    } catch (error) {
      return fail(this.parseSapError(error));
    }
  }
}
```

`ServiceResult<T>` is a discriminated union:
```typescript
type ServiceResult<T> =
  | { success: true; data: T }
  | { success: false; error: SapBusinessError };
```

### PurchaseOrderBaseService (`src/services/base/PurchaseOrderBaseService.ts`)

Extends `BaseService` with ancestor-existence verification. When a `getAll().filter()` returns empty results, it's ambiguous — is the parent entity missing, or are there genuinely no children? These helpers disambiguate:

- `verifyPoExists(poId)` — GET the PO header; returns 404 `ServiceResult` if not found
- `verifyPoItemExists(poId, itemId)` — verifies PO then item
- `verifyScheduleLineExists(poId, itemId, lineId)` — verifies PO → item → schedule line

## Service Classes

All services are module-level singletons (safe because SDK service accessors are stateless).

### PurchaseOrderService

| Method | SAP Operation | Pattern |
|--------|--------------|---------|
| `getById(id)` | GET with `$expand=toPurchaseOrderItem($expand=toScheduleLine)` | Select specific fields |
| `getAll(filters)` | GET with `$filter`, `$top`, `$skip` | Query builder |
| `create(input)` | POST (deep insert) | Single request creates header + items + schedule lines |
| `updateHeader(id, changes)` | GET then PATCH | Read-before-update with ETag |
| `getItems(id)` | GET with `$filter` | Verify PO exists on empty |
| `getItem(id, itemId)` | GET by composite key | Pad item number |
| `updateItem(id, itemId, changes)` | GET then PATCH | Read-before-update |
| `addItem(id, item)` | POST | Create new item on existing PO |
| `delete(id)` | DELETE | SAP soft-delete (sets deletion code) |
| `deleteItem(id, itemId)` | DELETE | SAP soft-delete |
| `deleteItemsBatch(id, items)` | Batch DELETE (one changeset per item) | Partial success tracking |
| `updateItemsBatch(id, items)` | Batch read + PATCH | Bulk ETag fetch, per-item results |

### Key Implementation Patterns

**Read-Before-Update**: All PATCH operations first read the entity to get its ETag (optimistic locking), merge changes onto the hydrated entity, then PUT the full entity back:
```
1. GET /entity/{key} → get entity with ETag
2. Merge user's changes onto entity fields
3. PATCH /entity/{key} with If-Match: {ETag}
```

**Deep Insert on Create**: PO creation sends a single POST with the header, nested items, and nested schedule lines in one request. Uses raw OData wire-format property names for nested entities (SDK limitation).

**Item Number Normalization**: SAP stores item numbers as 5-digit zero-padded strings (`'00010'`). The `padItemNumber()` helper normalizes user input: `'10'` → `'00010'`, `'6'` → `'00006'`.

**Response Sanitization**: `sanitize<T>(data)` does a JSON round-trip to:
- Convert `BigNumber` → `number`
- Convert `Date`/`Moment` → ISO string
- Strip circular references and SDK internal properties

**Batch Operations**: Use SAP OData `$batch` with one changeset per item. Each item succeeds or fails independently. Response includes per-item results with `totalRequested`, `totalSucceeded`, `totalFailed`.

## Consumer-Facing vs SAP SDK Types

| Aspect | SAP SDK (Generated) | Consumer-Facing (Zod schemas) |
|--------|---------------------|-------------------------------|
| Numbers | `BigNumber` (Edm.Decimal) | `number` |
| Dates | `Date` / `Moment` | `string` (ISO format) |
| Field count | 50+ fields per entity | Curated subset of useful fields |
| Validation | None | Zod with regex, min/max, `.strict()` |
| Item numbers | Zero-padded (`'00010'`) | Accepted as-is, normalized internally |
| Naming | PascalCase (SAP convention) | camelCase (JS convention) |

## Error Parsing (`src/utils/error-parser.ts`)

SAP OData errors are deeply nested in SDK exception objects. `parseSapError()` extracts the structured error by traversing:
1. `error.rootCause?.response?.data` (SAP OData error body)
2. `error.cause?.response?.data`
3. `error.response?.data`
4. Falls back to `NETWORK_ERROR` for connectivity failures

Extracted fields: `httpStatus`, `code` (from OData `error.code`), `message`, `details[]` (from `error.innererror.errordetails`).
