import { BigNumber } from 'bignumber.js';
import { purchaseOrderService } from '../../generated/purchase-order-service/service.js';
import {
  batch,
  changeset,
} from '../../generated/purchase-order-service/BatchRequest.js';
import type { PurchaseOrder } from '../../generated/purchase-order-service/PurchaseOrder.js';
import type { PurchaseOrderItem } from '../../generated/purchase-order-service/PurchaseOrderItem.js';
import { PurchaseOrderBaseService } from '../base/PurchaseOrderBaseService.js';
import type { ServiceResult } from '../base/types.js';
import type {
  CreatePurchaseOrderInput,
  AddPOItemInput,
  UpdatePOHeaderInput,
  UpdatePOItemInput,
  PurchaseOrderFilters,
  BatchDeleteItemsInput,
  BatchDeleteResult,
  BatchDeleteItemResult,
  BatchUpdateItemsInput,
  BatchUpdateResult,
  BatchUpdateItemResult,
} from './types.js';

/**
 * SAP PO item numbers are always 5-digit zero-padded strings (e.g. '00010').
 * Callers and the LLM typically supply non-padded values ('10'). This helper
 * normalises to the SAP format so map lookups against SDK-returned data work.
 */
function padItemNumber(itemNumber: string): string {
  return itemNumber.padStart(5, '0');
}

export class PurchaseOrderService extends PurchaseOrderBaseService {
  private readonly svc = purchaseOrderService();

  async getById(
    purchaseOrderId: string,
  ): Promise<ServiceResult<PurchaseOrder>> {
    return this.execute(() => {
      const { purchaseOrderApi } = this.svc;
      return purchaseOrderApi
        .requestBuilder()
        .getByKey(purchaseOrderId)
        .select(
          purchaseOrderApi.schema.PURCHASE_ORDER,
          purchaseOrderApi.schema.COMPANY_CODE,
          purchaseOrderApi.schema.PURCHASE_ORDER_TYPE,
          purchaseOrderApi.schema.SUPPLIER,
          purchaseOrderApi.schema.PURCHASING_ORGANIZATION,
          purchaseOrderApi.schema.PURCHASING_GROUP,
          purchaseOrderApi.schema.PURCHASE_ORDER_DATE,
          purchaseOrderApi.schema.DOCUMENT_CURRENCY,
          purchaseOrderApi.schema.PAYMENT_TERMS,
          purchaseOrderApi.schema.INCOTERMS_CLASSIFICATION,
          purchaseOrderApi.schema.INCOTERMS_LOCATION_1,
          purchaseOrderApi.schema.INCOTERMS_VERSION,
          purchaseOrderApi.schema.INCOTERMS_LOCATION_2,
          purchaseOrderApi.schema.CASH_DISCOUNT_1_DAYS,
          purchaseOrderApi.schema.CASH_DISCOUNT_2_DAYS,
          purchaseOrderApi.schema.CASH_DISCOUNT_1_PERCENT,
          purchaseOrderApi.schema.CASH_DISCOUNT_2_PERCENT,
          purchaseOrderApi.schema.NET_PAYMENT_DAYS,
          purchaseOrderApi.schema.CREATED_BY_USER,
          purchaseOrderApi.schema.CREATION_DATE,
          purchaseOrderApi.schema.LAST_CHANGE_DATE_TIME,
          purchaseOrderApi.schema.PURCHASING_DOCUMENT_DELETION_CODE,
          purchaseOrderApi.schema.RELEASE_IS_NOT_COMPLETED,
          purchaseOrderApi.schema.PURCHASING_COMPLETENESS_STATUS,
          purchaseOrderApi.schema.TO_PURCHASE_ORDER_ITEM.select(
            this.svc.purchaseOrderItemApi.schema.PURCHASE_ORDER_ITEM,
            this.svc.purchaseOrderItemApi.schema.PURCHASE_ORDER_ITEM_TEXT,
            this.svc.purchaseOrderItemApi.schema.MATERIAL,
            this.svc.purchaseOrderItemApi.schema.ORDER_QUANTITY,
            this.svc.purchaseOrderItemApi.schema.PURCHASE_ORDER_QUANTITY_UNIT,
            this.svc.purchaseOrderItemApi.schema.NET_PRICE_AMOUNT,
            this.svc.purchaseOrderItemApi.schema.DOCUMENT_CURRENCY,
            this.svc.purchaseOrderItemApi.schema.PLANT,
            this.svc.purchaseOrderItemApi.schema.PURCHASING_DOCUMENT_DELETION_CODE,
            this.svc.purchaseOrderItemApi.schema.IS_COMPLETELY_DELIVERED,
            this.svc.purchaseOrderItemApi.schema.IS_FINALLY_INVOICED,
            this.svc.purchaseOrderItemApi.schema.TO_SCHEDULE_LINE,
          ),
        )
        .execute(this.destination);
    });
  }

  async getAll(
    filters?: PurchaseOrderFilters,
  ): Promise<ServiceResult<PurchaseOrder[]>> {
    return this.execute(() => {
      const { purchaseOrderApi } = this.svc;
      const builder = purchaseOrderApi
        .requestBuilder()
        .getAll()
        .select(
          purchaseOrderApi.schema.PURCHASE_ORDER,
          purchaseOrderApi.schema.COMPANY_CODE,
          purchaseOrderApi.schema.PURCHASE_ORDER_TYPE,
          purchaseOrderApi.schema.SUPPLIER,
          purchaseOrderApi.schema.PURCHASING_ORGANIZATION,
          purchaseOrderApi.schema.PURCHASING_GROUP,
          purchaseOrderApi.schema.PURCHASE_ORDER_DATE,
          purchaseOrderApi.schema.DOCUMENT_CURRENCY,
          purchaseOrderApi.schema.PAYMENT_TERMS,
          purchaseOrderApi.schema.CREATED_BY_USER,
          purchaseOrderApi.schema.CREATION_DATE,
          purchaseOrderApi.schema.PURCHASING_DOCUMENT_DELETION_CODE,
        );

      if (filters?.top !== undefined) builder.top(filters.top);
      if (filters?.skip !== undefined) builder.skip(filters.skip);

      const filterConditions = [];
      if (filters?.supplier) {
        filterConditions.push(
          purchaseOrderApi.schema.SUPPLIER.equals(filters.supplier),
        );
      }
      if (filters?.companyCode) {
        filterConditions.push(
          purchaseOrderApi.schema.COMPANY_CODE.equals(filters.companyCode),
        );
      }
      if (filters?.purchasingOrganization) {
        filterConditions.push(
          purchaseOrderApi.schema.PURCHASING_ORGANIZATION.equals(
            filters.purchasingOrganization,
          ),
        );
      }
      if (filters?.purchasingGroup) {
        filterConditions.push(
          purchaseOrderApi.schema.PURCHASING_GROUP.equals(
            filters.purchasingGroup,
          ),
        );
      }
      if (filters?.orderType) {
        filterConditions.push(
          purchaseOrderApi.schema.PURCHASE_ORDER_TYPE.equals(filters.orderType),
        );
      }

      if (filterConditions.length > 0) {
        builder.filter(...filterConditions);
      }

      return builder.execute(this.destination);
    });
  }

  async create(
    input: CreatePurchaseOrderInput,
  ): Promise<ServiceResult<PurchaseOrder>> {
    return this.execute(() => {
      const { purchaseOrderApi, purchaseOrderItemApi } = this.svc;

      const items = input.items.map((item, index) => {
        const deliveryMs = new Date(item.deliveryDate).getTime();
        if (Number.isNaN(deliveryMs)) {
          throw new Error(
            `Invalid deliveryDate "${item.deliveryDate}" for item ${item.itemNumber ?? index + 1}`,
          );
        }

        const poItem = purchaseOrderItemApi
          .entityBuilder()
          .purchaseOrderItem(item.itemNumber ?? String((index + 1) * 10))
          .material(item.material)
          .orderQuantity(new BigNumber(item.quantity))
          .purchaseOrderQuantityUnit(item.unit)
          .plant(item.plant)
          .netPriceAmount(new BigNumber(item.netPrice))
          .netPriceQuantity(new BigNumber(item.priceUnit ?? 1))
          .build();

        if (item.description) {
          poItem.purchaseOrderItemText = item.description;
        }

        if (item.accountAssignment) {
          poItem.accountAssignmentCategory = item.accountAssignment.category;
        }

        // Deep insert: schedule line via OData navigation property.
        // Uses raw OData wire-format names (e.g. ScheduleLineDeliveryDate) because
        // the SDK's typed builders don't support nested entity creation in a single
        // request. This is a known SDK limitation for deep insert payloads.
        (poItem as unknown as Record<string, unknown>).toScheduleLine = [
          {
            ScheduleLineDeliveryDate: `/Date(${deliveryMs})/`,
            ScheduleLineOrderQuantity: String(item.quantity),
          },
        ];

        // Deep insert: account assignment if provided
        if (item.accountAssignment) {
          const acctAssignment: Record<string, string> = {};
          if (item.accountAssignment.costCenter) {
            acctAssignment.CostCenter = item.accountAssignment.costCenter;
          }
          if (item.accountAssignment.glAccount) {
            acctAssignment.GLAccount = item.accountAssignment.glAccount;
          }
          if (item.accountAssignment.wbsElement) {
            acctAssignment.WBSElement = item.accountAssignment.wbsElement;
          }
          (poItem as unknown as Record<string, unknown>).toAccountAssignment = [
            acctAssignment,
          ];
        }

        return poItem;
      });

      const entity = purchaseOrderApi
        .entityBuilder()
        .companyCode(input.companyCode)
        .purchaseOrderType(input.orderType)
        .supplier(input.supplier)
        .purchasingOrganization(input.purchasingOrg)
        .purchasingGroup(input.purchasingGroup)
        .documentCurrency(input.currency)
        .build();

      entity.toPurchaseOrderItem = items;

      return purchaseOrderApi
        .requestBuilder()
        .create(entity)
        .execute(this.destination);
    });
  }

  async updateHeader(
    purchaseOrderId: string,
    changes: UpdatePOHeaderInput,
  ): Promise<ServiceResult<PurchaseOrder>> {
    return this.execute(async () => {
      const { purchaseOrderApi } = this.svc;

      // Read first to get ETag for optimistic locking
      const existing = await purchaseOrderApi
        .requestBuilder()
        .getByKey(purchaseOrderId)
        .execute(this.destination);

      if (changes.supplier !== undefined) existing.supplier = changes.supplier;
      if (changes.paymentTerms !== undefined)
        existing.paymentTerms = changes.paymentTerms;
      if (changes.purchasingGroup !== undefined)
        existing.purchasingGroup = changes.purchasingGroup;
      if (changes.documentCurrency !== undefined)
        existing.documentCurrency = changes.documentCurrency;
      if (changes.incotermsClassification !== undefined)
        existing.incotermsClassification = changes.incotermsClassification;
      if (changes.incotermsLocation1 !== undefined)
        existing.incotermsLocation1 = changes.incotermsLocation1;
      if (changes.incotermsVersion !== undefined)
        existing.incotermsVersion = changes.incotermsVersion;
      if (changes.incotermsLocation2 !== undefined)
        existing.incotermsLocation2 = changes.incotermsLocation2;

      return purchaseOrderApi
        .requestBuilder()
        .update(existing)
        .execute(this.destination);
    });
  }

  async getItems(
    purchaseOrderId: string,
  ): Promise<ServiceResult<PurchaseOrderItem[]>> {
    const result = await this.execute(() => {
      const { purchaseOrderItemApi } = this.svc;
      return purchaseOrderItemApi
        .requestBuilder()
        .getAll()
        .filter(
          purchaseOrderItemApi.schema.PURCHASE_ORDER.equals(purchaseOrderId),
        )
        .execute(this.destination);
    });

    // Disambiguate: empty because PO has no items, or PO doesn't exist?
    if (result.success && result.data.length === 0) {
      const error = await this.verifyPoExists<PurchaseOrderItem[]>(
        purchaseOrderId,
        this.svc.purchaseOrderApi,
      );
      if (error) return error;
    }

    return result;
  }

  async getItem(
    purchaseOrderId: string,
    itemNumber: string,
  ): Promise<ServiceResult<PurchaseOrderItem>> {
    return this.execute(() => {
      const { purchaseOrderItemApi } = this.svc;
      return purchaseOrderItemApi
        .requestBuilder()
        .getByKey(purchaseOrderId, itemNumber)
        .execute(this.destination);
    });
  }

  async updateItem(
    purchaseOrderId: string,
    itemNumber: string,
    changes: UpdatePOItemInput,
  ): Promise<ServiceResult<PurchaseOrderItem>> {
    return this.execute(async () => {
      const { purchaseOrderItemApi } = this.svc;

      const existing = await purchaseOrderItemApi
        .requestBuilder()
        .getByKey(purchaseOrderId, itemNumber)
        .execute(this.destination);

      if (changes.quantity !== undefined)
        existing.orderQuantity = new BigNumber(changes.quantity);
      if (changes.plant !== undefined) existing.plant = changes.plant;
      if (changes.description !== undefined)
        existing.purchaseOrderItemText = changes.description;

      return purchaseOrderItemApi
        .requestBuilder()
        .update(existing)
        .execute(this.destination);
    });
  }

  /**
   * Deletes a purchase order. In SAP, the OData DELETE on
   * API_PURCHASEORDER_PROCESS_SRV sets the PurchasingDocumentDeletionCode
   * (soft delete / deletion indicator), it does NOT hard-delete the document.
   */
  async delete(purchaseOrderId: string): Promise<ServiceResult<void>> {
    return this.execute(() => {
      const { purchaseOrderApi } = this.svc;
      return purchaseOrderApi
        .requestBuilder()
        .delete(purchaseOrderId)
        .execute(this.destination);
    });
  }

  async deleteItem(
    purchaseOrderId: string,
    itemNumber: string,
  ): Promise<ServiceResult<void>> {
    return this.execute(() => {
      const { purchaseOrderItemApi } = this.svc;
      return purchaseOrderItemApi
        .requestBuilder()
        .delete(purchaseOrderId, itemNumber)
        .execute(this.destination);
    });
  }

  async addItem(
    purchaseOrderId: string,
    item: AddPOItemInput,
  ): Promise<ServiceResult<PurchaseOrderItem>> {
    return this.execute(() => {
      const { purchaseOrderItemApi } = this.svc;

      const entity = purchaseOrderItemApi
        .entityBuilder()
        .purchaseOrder(purchaseOrderId)
        .purchaseOrderItem(item.itemNumber)
        .material(item.material)
        .orderQuantity(new BigNumber(item.quantity))
        .purchaseOrderQuantityUnit(item.unit)
        .plant(item.plant)
        .netPriceAmount(new BigNumber(item.netPrice))
        .netPriceQuantity(new BigNumber(item.priceUnit ?? 1))
        .build();

      if (item.description) {
        entity.purchaseOrderItemText = item.description;
      }

      return purchaseOrderItemApi
        .requestBuilder()
        .create(entity)
        .execute(this.destination);
    });
  }

  async deleteItemsBatch(
    purchaseOrderId: string,
    input: BatchDeleteItemsInput,
  ): Promise<ServiceResult<BatchDeleteResult>> {
    return this.execute(async () => {
      const { purchaseOrderItemApi } = this.svc;

      // One changeset per item → partial-success semantics
      const changesets = input.items.map((itemNumber) =>
        changeset(
          purchaseOrderItemApi
            .requestBuilder()
            .delete(purchaseOrderId, padItemNumber(itemNumber)),
        ),
      );

      const responses = await batch(...changesets).execute(this.destination);

      const results: BatchDeleteItemResult[] = input.items.map(
        (itemNumber, index) => {
          const response = responses[index];
          if (!response) {
            return {
              purchaseOrderItem: itemNumber,
              success: false as const,
              error: {
                httpStatus: 500,
                code: 'BATCH_MISMATCH',
                message: 'No response received for this item',
              },
            };
          }

          if (response.isSuccess()) {
            return { purchaseOrderItem: itemNumber, success: true };
          }

          // ErrorResponse — extract SAP error details from body
          const errBody = response.isError() ? response : undefined;
          const sapErr = errBody?.body?.error;
          return {
            purchaseOrderItem: itemNumber,
            success: false,
            error: {
              httpStatus: errBody?.httpCode ?? 500,
              code: sapErr?.code ?? 'UNKNOWN',
              message:
                sapErr?.message?.value ?? 'Delete failed for this item',
            },
          };
        },
      );

      const totalSucceeded = results.filter((r) => r.success).length;
      return {
        purchaseOrder: purchaseOrderId,
        totalRequested: input.items.length,
        totalSucceeded,
        totalFailed: input.items.length - totalSucceeded,
        results,
      };
    });
  }

  /**
   * Batch-update PO items using OData $batch with per-changeset partial-success.
   *
   * **Note:** reads ALL items for the PO in a single call to obtain ETags for
   * optimistic concurrency. Cost scales with PO size, not update count. If this
   * becomes a hotspot on large POs, consider a targeted `$filter` by item number.
   */
  async updateItemsBatch(
    purchaseOrderId: string,
    input: BatchUpdateItemsInput,
  ): Promise<ServiceResult<BatchUpdateResult>> {
    return this.execute(async () => {
      const { purchaseOrderItemApi } = this.svc;

      // Read items for this PO, selecting only the fields we need for the
      // merge + ETag. This avoids fetching every column on large POs.
      const allItems = await purchaseOrderItemApi
        .requestBuilder()
        .getAll()
        .select(
          purchaseOrderItemApi.schema.PURCHASE_ORDER_ITEM,
          purchaseOrderItemApi.schema.ORDER_QUANTITY,
          purchaseOrderItemApi.schema.PLANT,
          purchaseOrderItemApi.schema.PURCHASE_ORDER_ITEM_TEXT,
        )
        .filter(
          purchaseOrderItemApi.schema.PURCHASE_ORDER.equals(purchaseOrderId),
        )
        .execute(this.destination);

      // SAP returns zero-padded item numbers ('00010'); callers may send
      // non-padded ('10'). Key the map by the padded form so lookups match.
      const itemMap = new Map(
        allItems.map((item) => [item.purchaseOrderItem, item]),
      );

      // Separate items into found (updatable) and not-found
      const resultMap = new Map<string, BatchUpdateItemResult>();
      const updatable: typeof input.items = [];

      const seen = new Set<string>();
      for (const update of input.items) {
        const padded = padItemNumber(update.itemNumber);
        if (seen.has(padded)) {
          resultMap.set(update.itemNumber, {
            purchaseOrderItem: update.itemNumber,
            success: false,
            error: {
              httpStatus: 400,
              code: 'DUPLICATE',
              message: `Duplicate item number in batch: ${update.itemNumber}`,
            },
          });
          continue;
        }
        seen.add(padded);
        const existing = itemMap.get(padded);
        if (!existing) {
          resultMap.set(update.itemNumber, {
            purchaseOrderItem: update.itemNumber,
            success: false,
            error: {
              httpStatus: 404,
              code: 'NOT_FOUND',
              message: `Item ${update.itemNumber} not found on PO ${purchaseOrderId}`,
            },
          });
        } else {
          // Apply changes to entity (ETag preserved from read)
          if (update.quantity !== undefined)
            existing.orderQuantity = new BigNumber(update.quantity);
          if (update.plant !== undefined) existing.plant = update.plant;
          if (update.description !== undefined)
            existing.purchaseOrderItemText = update.description;
          updatable.push(update);
        }
      }

      // Batch-update items that were found
      if (updatable.length > 0) {
        const changesets = updatable.map((update) => {
          const entity = itemMap.get(padItemNumber(update.itemNumber))!;
          return changeset(
            purchaseOrderItemApi.requestBuilder().update(entity),
          );
        });

        const responses = await batch(...changesets).execute(this.destination);

        updatable.forEach((update, batchIndex) => {
          const response = responses[batchIndex];
          if (!response) {
            resultMap.set(update.itemNumber, {
              purchaseOrderItem: update.itemNumber,
              success: false,
              error: {
                httpStatus: 500,
                code: 'BATCH_MISMATCH',
                message: 'No response received for this item',
              },
            });
            return;
          }
          if (response.isSuccess()) {
            // Only write success if key isn't already occupied (e.g. by a
            // DUPLICATE error recorded during the dedup pass above).
            if (!resultMap.has(update.itemNumber)) {
              resultMap.set(update.itemNumber, {
                purchaseOrderItem: update.itemNumber,
                success: true,
              });
            }
          } else {
            const errBody = response.isError() ? response : undefined;
            const sapErr = errBody?.body?.error;
            resultMap.set(update.itemNumber, {
              purchaseOrderItem: update.itemNumber,
              success: false,
              error: {
                httpStatus: errBody?.httpCode ?? 500,
                code: sapErr?.code ?? 'UNKNOWN',
                message:
                  sapErr?.message?.value ?? 'Update failed for this item',
              },
            });
          }
        });
      }

      // Return results in original input order
      const results: BatchUpdateItemResult[] = input.items.map((item) => {
        const entry = resultMap.get(item.itemNumber);
        if (!entry) {
          return {
            purchaseOrderItem: item.itemNumber,
            success: false as const,
            error: {
              httpStatus: 500,
              code: 'INTERNAL',
              message: `No result recorded for item ${item.itemNumber}`,
            },
          };
        }
        return entry;
      });
      const totalSucceeded = results.filter((r) => r.success).length;

      return {
        purchaseOrder: purchaseOrderId,
        totalRequested: input.items.length,
        totalSucceeded,
        totalFailed: input.items.length - totalSucceeded,
        results,
      };
    });
  }
}
