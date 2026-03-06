# 4. Purchase Order Data Model

## Entity Hierarchy

A Purchase Order in SAP is not a single flat record — it's a tree of related entities:

```
PurchaseOrder (Header)
├── PurchaseOrderNote[]              (header-level text)
└── PurchaseOrderItem[]              (line items)
    ├── PurchaseOrderItemNote[]      (item-level text)
    ├── PurOrdAccountAssignment[]    (cost allocation)
    ├── PurOrdPricingElement[]       (pricing conditions)
    └── PurchaseOrderScheduleLine[]  (delivery schedules)
        └── POSubcontractingComponent[] (BOM components)
```

The SAP OData service is `API_PURCHASEORDER_PROCESS_SRV`.

---

## Purchase Order Header

**SAP Entity**: `A_PurchaseOrder`
**Key**: `PurchaseOrder` (10-char string, e.g., `"4500000001"`)

### Consumer-Facing Fields (API response)

| Field | Type | Description |
|-------|------|-------------|
| `purchaseOrder` | string | PO number (key) |
| `companyCode` | string | Company code (e.g., `"1710"`) |
| `purchaseOrderType` | string | Document type (e.g., `"NB"` = standard) |
| `supplier` | string | Supplier number |
| `purchasingOrganization` | string | Purchasing org |
| `purchasingGroup` | string | Purchasing group |
| `purchaseOrderDate` | string | PO date (ISO) |
| `documentCurrency` | string | Currency (e.g., `"USD"`) |
| `paymentTerms` | string | Payment terms key (e.g., `"NT30"`) |
| `cashDiscount1Days` | number | Cash discount period 1 |
| `cashDiscount1Percent` | number | Cash discount % 1 |
| `cashDiscount2Days` | number | Cash discount period 2 |
| `cashDiscount2Percent` | number | Cash discount % 2 |
| `netPaymentDays` | number | Net payment days |
| `incotermsVersion` | string | Incoterms version (e.g., `"2020"`) |
| `incotermsLocation2` | string | Incoterms location 2 |
| `createdByUser` | string | Created by |
| `creationDate` | string | Creation date (ISO) |
| `toPurchaseOrderItem` | Item[] | Embedded line items |

### Additional SAP Fields (full entity, not exposed in consumer API)

| Field | Description |
|-------|-------------|
| `purchasingDocumentDeletionCode` | Soft-delete indicator |
| `purchasingProcessingStatus` | Processing state |
| `lastChangeDateTime` | Last modification timestamp |
| `purchaseOrderSubtype` | Document subtype |
| `language` | Language key |
| `exchangeRate` / `exchangeRateIsFixed` | FX rate |
| `validityStartDate` / `validityEndDate` | Validity period |
| `supplierQuotationExternalId` | Quotation reference |
| `purchasingCollectiveNumber` | Collective number |
| `supplierRespSalesPersonName` | Supplier contact |
| `supplierPhoneNumber` | Supplier phone |
| `supplyingSupplier` / `supplyingPlant` | Stock transport order fields |
| `incotermsClassification` | Incoterms part 1 (e.g., `"FOB"`) |
| `incotermsLocation1` | Incoterms location 1 |
| `correspncExternalReference` / `correspncInternalReference` | Reference numbers |
| `invoicingParty` | Different invoicing party |
| `releaseIsNotCompleted` | Release status |
| `purchasingCompletenessStatus` | Completeness flag |
| `manualSupplierAddressId` | Manual address |
| `address*` fields | Full supplier address (city, street, postal, country, etc.) |
| `purgAggrgd*` fields | Product compliance statuses |

### Updatable Header Fields (via PATCH)

| Field | Max Length | Notes |
|-------|-----------|-------|
| `supplier` | 10 | Supplier number |
| `paymentTerms` | 4 | Payment terms key |
| `purchasingGroup` | 3 | Purchasing group |
| `documentCurrency` | 5 | Currency key |
| `incotermsClassification` | 3 | Incoterms part 1 |
| `incotermsLocation1` | 70 | Incoterms location 1 |
| `incotermsVersion` | 4 | Incoterms version |
| `incotermsLocation2` | 70 | Incoterms location 2 |

---

## Purchase Order Item

**SAP Entity**: `A_PurchaseOrderItem`
**Keys**: `PurchaseOrder` + `PurchaseOrderItem` (5-digit zero-padded, e.g., `"00010"`)

### Consumer-Facing Fields (API response)

| Field | Type | Description |
|-------|------|-------------|
| `purchaseOrder` | string | Parent PO number |
| `purchaseOrderItem` | string | Item number (zero-padded) |
| `purchasingDocumentDeletionCode` | string | Deletion indicator |
| `purchaseOrderItemText` | string | Short description (max 40 chars) |
| `plant` | string | Plant code |
| `storageLocation` | string | Storage location |
| `materialGroup` | string | Material group |
| `material` | string | Material number |
| `supplierMaterialNumber` | string | Supplier's material number |
| `orderQuantity` | number | Order quantity |
| `purchaseOrderQuantityUnit` | string | Unit of measure |
| `orderPriceUnit` | string | Price unit |
| `netPriceAmount` | number | Net price per unit |
| `netPriceQuantity` | number | Price quantity |
| `documentCurrency` | string | Currency |
| `taxCode` | string | Tax code |
| `purchaseOrderItemCategory` | string | Item category |
| `accountAssignmentCategory` | string | Account assignment type |
| `goodsReceiptIsExpected` | boolean | GR expected |
| `invoiceIsExpected` | boolean | Invoice expected |
| `invoiceIsGoodsReceiptBased` | boolean | GR-based invoice verification |
| `purchaseContract` / `purchaseContractItem` | string | Contract reference |
| `isCompletelyDelivered` | boolean | Delivery complete |
| `isFinallyInvoiced` | boolean | Final invoice posted |
| `purchaseRequisition` / `purchaseRequisitionItem` | string | Requisition reference |
| `isReturnsItem` | boolean | Returns item flag |
| `requisitionerName` | string | Requester name |
| `incotermsClassification` | string | Incoterms (item-level) |
| `incotermsTransferLocation` | string | Incoterms location |

### Updatable Item Fields (via PATCH — strict schema)

| Field | Type | Notes |
|-------|------|-------|
| `quantity` | number | Must be ≥ 0 (0 = SAP soft-delete for some doc types) |
| `plant` | string | Plant code |
| `description` | string | Maps to `purchaseOrderItemText` |

### Create Item Fields

| Field | Required | Type | Notes |
|-------|----------|------|-------|
| `itemNumber` | on add | string | Auto-generated on PO create |
| `material` | yes | string | Material number |
| `description` | no | string | Short text |
| `quantity` | yes | number | Must be > 0 |
| `unit` | yes | string | Unit of measure |
| `plant` | yes | string | Plant code |
| `netPrice` | yes | number | Must be ≥ 0 |
| `priceUnit` | no | number | Defaults to 1 |
| `deliveryDate` | yes | string | ISO date (YYYY-MM-DD) |
| `accountAssignment` | no | object | Cost allocation |

---

## Purchase Order Note

**SAP Entity**: `A_PurchaseOrderNote`
**Keys**: `PurchaseOrder` + `TextObjectType` + `Language`

| Field | Type | Description |
|-------|------|-------------|
| `purchaseOrder` | string | PO number |
| `textObjectType` | `"F01"` or `"F02"` | `F01` = Header Text (supplier-facing), `F02` = Header Note (internal) |
| `language` | string | 2-char language key (e.g., `"EN"`) |
| `plainLongText` | string | The note content |

Item-level notes (`A_PurchaseOrderItemNote`) add `purchaseOrderItem` to the key.

---

## Purchase Order Schedule Line

**SAP Entity**: `A_PurchaseOrderScheduleLine`
**Keys**: `PurchasingDocument` + `PurchasingDocumentItem` + `ScheduleLine`

| Field | Type | Description |
|-------|------|-------------|
| `purchasingDocument` | string | PO number |
| `purchasingDocumentItem` | string | Item number |
| `scheduleLine` | string | Schedule line counter |
| `delivDateCategory` | string | Delivery date category |
| `scheduleLineDeliveryDate` | string | Delivery date |
| `purchaseOrderQuantityUnit` | string | Unit of measure |
| `scheduleLineOrderQuantity` | number | Scheduled quantity |
| `scheduleLineDeliveryTime` | string | Delivery time (HH:MM:SS) |
| `schedLineStscDeliveryDate` | string | Statistical delivery date |
| `purchaseRequisition` / `purchaseRequisitionItem` | string | Requisition reference |
| `scheduleLineCommittedQuantity` | number | Committed quantity |
| `performancePeriodStartDate` / `performancePeriodEndDate` | string | Performance period |

> **Important**: Delivery dates live on the schedule line, not on the item. When the AI pipeline updates a "delivery date," it actually updates the schedule line via a separate API call after updating the item.

---

## Account Assignment

**SAP Entity**: `A_PurOrdAccountAssignment`
**Keys**: `PurchaseOrder` + `PurchaseOrderItem` + `AccountAssignmentNumber`

| Field | Type | Description |
|-------|------|-------------|
| `accountAssignmentNumber` | string | Sequential number |
| `quantity` | number | Assigned quantity |
| `purgDocNetAmount` | number | Net amount |
| `glAccount` | string | G/L account |
| `costCenter` | string | Cost center |
| `profitCenter` | string | Profit center |
| `businessArea` | string | Business area |
| `wbsElement` | string | WBS element (project) |
| `orderId` | string | Internal order |
| `fund` / `fundsCenter` | string | Funds management |
| `functionalArea` | string | Functional area |
| `masterFixedAsset` / `fixedAsset` | string | Asset numbers |
| `projectNetwork` / `networkActivity` | string | Project network |
| `taxCode` / `taxJurisdiction` | string | Tax |
| `settlementReferenceDate` | string | Settlement date |
| ... and more (40+ fields total) | | |

---

## Pricing Element

**SAP Entity**: `A_PurOrdPricingElement`
**Keys**: 6-part composite (`PurchaseOrder` + `PurchaseOrderItem` + `PricingDocument` + `PricingDocumentItem` + `PricingProcedureStep` + `PricingProcedureCounter`)

| Field | Type | Description |
|-------|------|-------------|
| `conditionType` | string | Condition type (e.g., `"PB00"` = gross price) |
| `conditionRateValue` | number | Rate/percentage value |
| `conditionCurrency` | string | Currency |
| `conditionAmount` | number | Calculated amount |
| `conditionQuantity` | number | Pricing unit quantity |
| `conditionQuantityUnit` | string | Pricing unit |
| `conditionCategory` | string | Tax, freight, price, cost |
| `conditionOrigin` | string | Origin (manual, automatic, etc.) |
| `conditionIsManuallyChanged` | boolean | Manual override flag |
| ... and more (35+ fields total) | | |

Only 6 fields are updatable: `conditionRateValue`, `conditionCurrency`, `conditionQuantity`, `conditionQuantityUnit`, `priceDetnExchangeRate`, `conditionIsManuallyChanged`.

---

## Subcontracting Component

**SAP Entity**: `A_POSubcontractingComponent`
**Keys**: 5-part composite (`PurchaseOrder` + `PurchaseOrderItem` + `ScheduleLine` + `ReservationItem` + `RecordType`)

| Field | Type | Description |
|-------|------|-------------|
| `material` | string | Component material number |
| `bomItemDescription` | string | BOM item text |
| `requiredQuantity` | number | Required quantity |
| `baseUnit` | string | Base unit of measure |
| `requirementDate` | string | Requirement date |
| `withdrawnQuantity` | number | Already withdrawn |
| `plant` | string | Plant |
| `batch` | string | Batch number |

---

## Batch Operations

### Batch Delete Items
- Input: `{ items: ["10", "20", "30"] }` (1-5 digit item numbers, max 100)
- Route normalizes and deduplicates (strips leading zeros)
- Each item is a separate changeset — partial success possible
- Response: `{ totalRequested, totalSucceeded, totalFailed, results: [{ purchaseOrderItem, success, error? }] }`

### Batch Update Items
- Input: `{ items: [{ itemNumber: "10", quantity: 50 }, { itemNumber: "20", plant: "1710" }] }` (max 100)
- Strict schema — only `quantity`, `plant`, `description` are allowed
- Reads all items in one call for ETags, then updates each
- Response: same structure as batch delete

---

## Key Behaviors

**Soft Delete**: SAP DELETE on POs and items sets the `purchasingDocumentDeletionCode` field. The document is not physically removed from SAP.

**Item Numbering**: SAP convention is multiples of 10 (`00010`, `00020`, `00030`). The API accepts any format and normalizes internally via `padItemNumber()`.

**Deep Insert**: Creating a PO sends header + items + schedule lines in a single POST. Schedule lines use raw OData wire-format names due to SDK limitations with nested entity creation.
