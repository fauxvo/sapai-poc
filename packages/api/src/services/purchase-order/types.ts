import { z } from 'zod';

export const AccountAssignmentInputSchema = z.object({
  category: z.string(),
  costCenter: z.string().optional(),
  glAccount: z.string().optional(),
  wbsElement: z.string().optional(),
});

export const CreatePOItemInputSchema = z.object({
  itemNumber: z.string().optional(),
  material: z.string(),
  description: z.string().optional(),
  quantity: z.number().positive(),
  unit: z.string(),
  plant: z.string(),
  netPrice: z.number().nonnegative(),
  priceUnit: z.number().positive().optional(),
  deliveryDate: z.string(),
  accountAssignment: AccountAssignmentInputSchema.optional(),
});

/** Used when adding an item to an existing PO — itemNumber is required. */
export const AddPOItemInputSchema = CreatePOItemInputSchema.extend({
  itemNumber: z.string(),
});

export const CreatePurchaseOrderInputSchema = z.object({
  companyCode: z.string(),
  orderType: z.string(),
  supplier: z.string(),
  purchasingOrg: z.string(),
  purchasingGroup: z.string(),
  currency: z.string(),
  items: z.array(CreatePOItemInputSchema).min(1),
});

export const UpdatePOHeaderInputSchema = z.object({
  supplier: z.string().optional(),
  paymentTerms: z.string().optional(),
  purchasingGroup: z.string().optional(),
  documentCurrency: z.string().optional(),
  incotermsClassification: z.string().optional(),
  incotermsLocation1: z.string().optional(),
  incotermsVersion: z.string().max(4).optional(),
  incotermsLocation2: z.string().max(70).optional(),
});

export const UpdatePOItemInputSchema = z
  .object({
    // Intentionally nonnegative (allows 0). SAP behaviour for quantity = 0
    // varies by document type: some PO types treat it as a soft-deletion
    // signal, others raise a hard error. The agent layer's ZERO_QUANTITY
    // guardrail warns before sending, but direct REST callers bypass that
    // guardrail — use with caution.
    quantity: z.number().nonnegative().optional(),
    plant: z.string().optional(),
    description: z.string().optional(),
  })
  .strict();

export const PurchaseOrderFiltersSchema = z.object({
  supplier: z.string().optional(),
  companyCode: z.string().optional(),
  purchasingOrganization: z.string().optional(),
  purchasingGroup: z.string().optional(),
  orderType: z.string().optional(),
  top: z.coerce.number().positive().optional(),
  skip: z.coerce.number().nonnegative().optional(),
});

export type AccountAssignmentInput = z.infer<
  typeof AccountAssignmentInputSchema
>;
export type CreatePOItemInput = z.infer<typeof CreatePOItemInputSchema>;
export type AddPOItemInput = z.infer<typeof AddPOItemInputSchema>;
export type CreatePurchaseOrderInput = z.infer<
  typeof CreatePurchaseOrderInputSchema
>;
export type UpdatePOHeaderInput = z.infer<typeof UpdatePOHeaderInputSchema>;
export type UpdatePOItemInput = z.infer<typeof UpdatePOItemInputSchema>;
export type PurchaseOrderFilters = z.infer<typeof PurchaseOrderFiltersSchema>;

export const BatchDeleteItemsInputSchema = z.object({
  items: z.array(z.string().regex(/^0*[1-9]\d{0,4}$/, 'Item number must be 1-5 digits and non-zero')).min(1).max(100),
});

export const BatchDeleteItemResultSchema = z.object({
  purchaseOrderItem: z.string(),
  success: z.boolean(),
  error: z
    .object({
      httpStatus: z.number(),
      code: z.string(),
      message: z.string(),
    })
    .optional(),
});

export const BatchDeleteResultSchema = z.object({
  purchaseOrder: z.string(),
  totalRequested: z.number(),
  totalSucceeded: z.number(),
  totalFailed: z.number(),
  results: z.array(BatchDeleteItemResultSchema),
});

export type BatchDeleteItemsInput = z.infer<typeof BatchDeleteItemsInputSchema>;
export type BatchDeleteItemResult = z.infer<typeof BatchDeleteItemResultSchema>;
export type BatchDeleteResult = z.infer<typeof BatchDeleteResultSchema>;

export const BatchUpdateItemInputSchema = z
  .object({
    itemNumber: z.string().regex(/^0*[1-9]\d{0,4}$/, 'Item number must be 1-5 digits and non-zero'),
    // See UpdatePOItemInputSchema.quantity for zero-quantity SAP caveats.
    quantity: z.number().nonnegative().optional(),
    plant: z.string().optional(),
    description: z.string().optional(),
  })
  .strict();

export const BatchUpdateItemsInputSchema = z.object({
  items: z.array(BatchUpdateItemInputSchema).min(1).max(100),
});

export const BatchUpdateItemResultSchema = z.object({
  purchaseOrderItem: z.string(),
  success: z.boolean(),
  error: z
    .object({
      httpStatus: z.number(),
      code: z.string(),
      message: z.string(),
    })
    .optional(),
});

export const BatchUpdateResultSchema = z.object({
  purchaseOrder: z.string(),
  totalRequested: z.number(),
  totalSucceeded: z.number(),
  totalFailed: z.number(),
  results: z.array(BatchUpdateItemResultSchema),
});

export type BatchUpdateItemInput = z.infer<typeof BatchUpdateItemInputSchema>;
export type BatchUpdateItemsInput = z.infer<typeof BatchUpdateItemsInputSchema>;
export type BatchUpdateItemResult = z.infer<typeof BatchUpdateItemResultSchema>;
export type BatchUpdateResult = z.infer<typeof BatchUpdateResultSchema>;
