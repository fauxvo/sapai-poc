import type {
  ExecutionPlan,
  ExecutionResult,
  ExecutionActionResult,
  PlannedAction,
} from '@sapai-poc/shared';
import { PurchaseOrderService } from '../purchase-order/PurchaseOrderService.js';
import { PurchaseOrderScheduleLineService } from '../purchase-order-schedule-lines/PurchaseOrderScheduleLineService.js';
import { PurchaseOrderNoteService } from '../purchase-order-notes/PurchaseOrderNoteService.js';
import { LanguageSchema, TextObjectTypeSchema } from '../purchase-order-notes/types.js';
import { AuditLogger } from './AuditLogger.js';
import { PAYMENT_TERMS } from '../../routes/reference/payment-terms.js';
import { INCOTERMS } from '../../routes/reference/incoterms.js';

export interface ExecutorDeps {
  poService?: PurchaseOrderService;
  auditLogger?: AuditLogger;
  scheduleLineService?: PurchaseOrderScheduleLineService;
  noteService?: PurchaseOrderNoteService;
}

/** Validate and normalize textType/language from LLM-supplied fields. */
function parseNoteFields(fields: Record<string, unknown>): {
  textType: 'F01' | 'F02';
  language: string;
  error?: string;
} {
  const rawTextType = fields.textType;
  const rawLang = fields.language;
  const typeResult = TextObjectTypeSchema.safeParse(rawTextType ?? 'F01');
  if (!typeResult.success) {
    return {
      textType: 'F01',
      language: '',
      error: `Invalid text type "${rawTextType}". Must be F01 (supplier-facing) or F02 (internal).`,
    };
  }
  const textType = typeResult.data;
  const langResult = LanguageSchema.safeParse(rawLang);
  const language = langResult.success ? langResult.data : (rawLang == null ? 'EN' : undefined);
  if (!language) {
    return { textType, language: '', error: `Invalid language code "${rawLang}". Use a 2-character ISO 639-1 code (e.g., EN, DE, FR).` };
  }
  return { textType, language };
}

// ---------------------------------------------------------------------------
// WRITABLE_FIELDS — explicit whitelist per intent.  Any field NOT listed here
// is silently stripped before the SAP call and logged as a security audit
// event.  This is the last line of defense against restricted/injected fields.
// ---------------------------------------------------------------------------

const WRITABLE_FIELDS: Record<string, Set<string>> = {
  UPDATE_PO_ITEM: new Set([
    'quantity',
    'plant',
    'description',
    'deliveryDate',
    'scheduleLineNumber',
  ]),
  UPDATE_PO_HEADER: new Set([
    'supplier',
    'paymentTerms',
    'purchasingGroup',
    'documentCurrency',
    'incotermsClassification',
    'incotermsLocation1',
    'incotermsVersion',
    'incotermsLocation2',
  ]),
  BATCH_UPDATE_PO_ITEMS: new Set([
    'items', // array field — individual item fields are validated below
  ]),
  BATCH_DELETE_PO_ITEMS: new Set([
    'items', // array of item number strings
  ]),
};

/**
 * Fields allowed inside each item of a BATCH_UPDATE_PO_ITEMS items array.
 *
 * TODO: Add 'deliveryDate' once batch schedule-line updates are supported.
 * Currently delivery-date changes require a separate schedule-line PATCH per
 * item (handled by UPDATE_PO_ITEM), so it's intentionally excluded here.
 */
const BATCH_ITEM_WRITABLE_FIELDS = new Set([
  'itemNumber',
  'quantity',
  'plant',
  'description',
]);

/**
 * Strip unauthorized fields from `body` **in place**, returning the list of
 * removed keys. Callers must pass a shallow copy if the original must not be
 * mutated.
 */
function stripDisallowedFields(
  body: Record<string, unknown>,
  whitelist: Set<string>,
): string[] {
  const stripped: string[] = [];
  for (const key of Object.keys(body)) {
    if (!whitelist.has(key)) {
      stripped.push(key);
      delete body[key];
    }
  }
  return stripped;
}

export class Executor {
  private poService: PurchaseOrderService;
  private scheduleLineService: PurchaseOrderScheduleLineService;
  private noteService: PurchaseOrderNoteService;
  private auditLogger: AuditLogger;

  constructor(deps: ExecutorDeps = {}) {
    this.poService = deps.poService ?? new PurchaseOrderService();
    this.scheduleLineService =
      deps.scheduleLineService ?? new PurchaseOrderScheduleLineService();
    this.noteService = deps.noteService ?? new PurchaseOrderNoteService();
    this.auditLogger = deps.auditLogger ?? new AuditLogger();
  }

  async execute(
    plan: ExecutionPlan,
    conversationId?: string,
    runId?: string,
  ): Promise<ExecutionResult> {
    const results: ExecutionActionResult[] = [];
    let overallSuccess = true;

    let hasPriorFailure = false;

    for (let action of plan.intents) {
      // Stop executing write operations after a prior failure
      const isWrite = action.apiCall.method !== 'GET';
      if (hasPriorFailure && isWrite) {
        const skipped: ExecutionActionResult = {
          intentId: action.intentId,
          success: false,
          error: 'Skipped due to prior action failure',
        };
        results.push(skipped);
        overallSuccess = false;
        continue;
      }

      // --- Field whitelist enforcement ---
      const whitelist = WRITABLE_FIELDS[action.intentId];
      if (whitelist && action.apiCall.body) {
        // Deep-enough copy so we never mutate the original plan object —
        // copy the apiCall, shallow-copy the body, and shallow-copy each
        // batch item since enforceWhitelist deletes keys in-place.
        const bodyCopy: Record<string, unknown> = { ...action.apiCall.body };
        if (
          Array.isArray(bodyCopy.items) &&
          bodyCopy.items.length > 0 &&
          typeof bodyCopy.items[0] === 'object' &&
          bodyCopy.items[0] !== null
        ) {
          bodyCopy.items = (bodyCopy.items as Record<string, unknown>[]).map(
            (i) => ({ ...i }),
          );
        }
        action = { ...action, apiCall: { ...action.apiCall, body: bodyCopy } };
        const stripped = stripDisallowedFields(bodyCopy, whitelist);

        // For batch updates, also enforce per-item whitelist
        if (
          action.intentId === 'BATCH_UPDATE_PO_ITEMS' &&
          Array.isArray(bodyCopy.items)
        ) {
          for (const item of bodyCopy.items as Record<
            string,
            unknown
          >[]) {
            stripped.push(
              ...stripDisallowedFields(item, BATCH_ITEM_WRITABLE_FIELDS),
            );
          }
        }

        if (stripped.length > 0) {
          await this.auditLogger.log({
            conversationId,
            runId,
            planId: plan.planId,
            phase: 'execute',
            input: {
              securityEvent: 'FIELD_WHITELIST_STRIPPED',
              intentId: action.intentId,
              strippedFields: stripped,
            },
            output: { message: `Stripped unauthorized fields: ${stripped.join(', ')}` },
            durationMs: 0,
          });
        }
      }

      const start = Date.now();
      let actionResult: ExecutionActionResult;

      try {
        actionResult = await this.executeAction(action);
      } catch (err) {
        actionResult = {
          intentId: action.intentId,
          success: false,
          error: err instanceof Error ? err.message : 'Unknown execution error',
        };
      }

      const durationMs = Date.now() - start;

      if (!actionResult.success) {
        overallSuccess = false;
        hasPriorFailure = true;
      }

      results.push(actionResult);

      // Log each action execution
      await this.auditLogger.log({
        conversationId,
        runId,
        planId: plan.planId,
        phase: actionResult.success ? 'execute' : 'error',
        input: {
          intentId: action.intentId,
          apiCall: action.apiCall,
        },
        output: actionResult,
        durationMs,
      });
    }

    return {
      planId: plan.planId,
      executedAt: new Date().toISOString(),
      results,
      overallSuccess,
    };
  }

  private async executeAction(
    action: PlannedAction,
  ): Promise<ExecutionActionResult> {
    const fields = action.apiCall.body ?? {};
    const path = action.apiCall.path;

    // Extract PO number and item ID from path
    const poMatch = path.match(/\/purchase-orders\/(\d+)/);
    const itemMatch = path.match(/\/items\/(\d+)/);
    const poNumber = poMatch?.[1];
    const itemId = itemMatch?.[1];

    switch (action.intentId) {
      case 'GET_PURCHASE_ORDER': {
        if (!poNumber)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number',
          };
        const result = await this.poService.getById(poNumber);
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true, data: result.data };
      }

      case 'LIST_PURCHASE_ORDERS': {
        const result = await this.poService.getAll(
          fields as Record<string, string>,
        );
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true, data: result.data };
      }

      case 'CREATE_PURCHASE_ORDER': {
        const result = await this.poService.create(
          fields as Parameters<PurchaseOrderService['create']>[0],
        );
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true, data: result.data };
      }

      case 'UPDATE_PO_HEADER': {
        if (!poNumber)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number',
          };
        const result = await this.poService.updateHeader(poNumber, fields);
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true, data: result.data };
      }

      case 'UPDATE_PO_ITEM': {
        if (!poNumber || !itemId)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number or item ID',
          };

        // Separate delivery date and schedule line metadata from item-level
        // fields — delivery date lives on the schedule line in SAP, not the
        // item header.
        const {
          deliveryDate,
          scheduleLineNumber: slNumber,
          ...itemFields
        } = fields as Record<string, unknown>;

        // Resolve schedule line number: prefer explicit metadata from entity
        // resolution (which reads the actual first schedule line), fall back
        // to SAP's default '0001'.
        const scheduleLineId = slNumber ? String(slNumber) : '0001';

        // Update item-level fields (quantity, plant, etc.)
        let itemData: unknown = undefined;
        const hasItemFields = Object.keys(itemFields).length > 0;
        if (hasItemFields) {
          const result = await this.poService.updateItem(
            poNumber,
            itemId,
            itemFields,
          );
          if (!result.success)
            return {
              intentId: action.intentId,
              success: false,
              error: result.error.message,
            };
          itemData = result.data;
        }

        // Update delivery date on the schedule line
        if (deliveryDate) {
          const slResult =
            await this.scheduleLineService.updateScheduleLine(
              poNumber,
              itemId,
              scheduleLineId,
              { scheduleLineDeliveryDate: String(deliveryDate) },
            );
          if (!slResult.success)
            return {
              intentId: action.intentId,
              success: false,
              partialSuccess: hasItemFields,
              data: itemData,
              error: hasItemFields
                ? `Item fields (${Object.keys(itemFields).join(', ')}) were successfully written to SAP, but the delivery date change failed: ${slResult.error.message}. Only the delivery date needs to be corrected — do not re-apply item field changes.`
                : `Delivery date change failed: ${slResult.error.message}`,
            };
        }

        return {
          intentId: action.intentId,
          success: true,
          data: { ...(itemData as Record<string, unknown> | undefined), deliveryDate },
        };
      }

      case 'ADD_PO_ITEM': {
        if (!poNumber)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number',
          };
        const result = await this.poService.addItem(
          poNumber,
          fields as Parameters<PurchaseOrderService['addItem']>[1],
        );
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true, data: result.data };
      }

      case 'DELETE_PURCHASE_ORDER': {
        if (!poNumber)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number',
          };
        const result = await this.poService.delete(poNumber);
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true };
      }

      case 'DELETE_PO_ITEM': {
        if (!poNumber || !itemId)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number or item ID',
          };
        const result = await this.poService.deleteItem(poNumber, itemId);
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true };
      }

      case 'BATCH_DELETE_PO_ITEMS': {
        if (!poNumber)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number',
          };
        const items = (fields as { items?: string[] }).items;
        if (!items || items.length === 0)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing item numbers',
          };
        const result = await this.poService.deleteItemsBatch(poNumber, {
          items,
        });
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        if (result.data.totalFailed > 0)
          return {
            intentId: action.intentId,
            success: false,
            partialSuccess: result.data.totalSucceeded > 0,
            data: result.data,
            error: `${result.data.totalFailed} of ${result.data.totalRequested} items failed to delete`,
          };
        return {
          intentId: action.intentId,
          success: true,
          data: result.data,
        };
      }

      case 'BATCH_UPDATE_PO_ITEMS': {
        if (!poNumber)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number',
          };
        const updateItems = (
          fields as {
            items?: Array<{
              itemNumber: string;
              quantity?: number;
              plant?: string;
              description?: string;
            }>;
          }
        ).items;
        if (!updateItems || updateItems.length === 0)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing items to update',
          };
        const result = await this.poService.updateItemsBatch(poNumber, {
          items: updateItems,
        });
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        if (result.data.totalFailed > 0)
          return {
            intentId: action.intentId,
            success: false,
            partialSuccess: result.data.totalSucceeded > 0,
            data: result.data,
            error: `${result.data.totalFailed} of ${result.data.totalRequested} items failed to update`,
          };
        return {
          intentId: action.intentId,
          success: true,
          data: result.data,
        };
      }

      case 'GET_PO_ITEMS': {
        if (!poNumber)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number',
          };
        const result = await this.poService.getItems(poNumber);
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true, data: result.data };
      }

      case 'GET_PO_ITEM': {
        if (!poNumber || !itemId)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number or item ID',
          };
        const result = await this.poService.getItem(poNumber, itemId);
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true, data: result.data };
      }

      case 'LIST_PAYMENT_TERMS': {
        return {
          intentId: action.intentId,
          success: true,
          data: PAYMENT_TERMS,
        };
      }

      case 'LIST_INCOTERMS': {
        return {
          intentId: action.intentId,
          success: true,
          data: INCOTERMS,
        };
      }

      case 'GET_PO_NOTES': {
        if (!poNumber)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number',
          };
        const result = await this.noteService.getNotes(poNumber);
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true, data: result.data };
      }

      case 'UPDATE_PO_NOTE': {
        if (!poNumber)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number',
          };
        const noteFields = parseNoteFields(fields);
        if (noteFields.error)
          return {
            intentId: action.intentId,
            success: false,
            error: noteFields.error,
          };
        const { plainLongText } = fields;
        if (typeof plainLongText !== 'string' || !plainLongText)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing note text (plainLongText)',
          };
        const result = await this.noteService.updateNote(
          poNumber,
          noteFields.textType,
          noteFields.language,
          { plainLongText },
        );
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true, data: result.data };
      }

      case 'CREATE_PO_NOTE': {
        if (!poNumber)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number',
          };
        const noteFields = parseNoteFields(fields);
        if (noteFields.error)
          return {
            intentId: action.intentId,
            success: false,
            error: noteFields.error,
          };
        const { plainLongText } = fields;
        if (typeof plainLongText !== 'string' || !plainLongText)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing note text (plainLongText)',
          };
        const result = await this.noteService.createNote(poNumber, {
          textObjectType: noteFields.textType,
          language: noteFields.language,
          plainLongText,
        });
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true, data: result.data };
      }

      case 'DELETE_PO_NOTE': {
        if (!poNumber)
          return {
            intentId: action.intentId,
            success: false,
            error: 'Missing PO number',
          };
        const noteFields = parseNoteFields(fields);
        if (noteFields.error)
          return {
            intentId: action.intentId,
            success: false,
            error: noteFields.error,
          };
        const result = await this.noteService.deleteNote(
          poNumber,
          noteFields.textType,
          noteFields.language,
        );
        if (!result.success)
          return {
            intentId: action.intentId,
            success: false,
            error: result.error.message,
          };
        return { intentId: action.intentId, success: true };
      }

      default:
        return {
          intentId: action.intentId,
          success: false,
          error: `Unknown intent: ${action.intentId}`,
        };
    }
  }
}
