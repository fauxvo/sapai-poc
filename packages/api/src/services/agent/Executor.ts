import type {
  ExecutionPlan,
  ExecutionResult,
  ExecutionActionResult,
  PlannedAction,
} from '@sapai/shared';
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
function parseNoteFields(fields: Record<string, string>): {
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
  ): Promise<ExecutionResult> {
    const results: ExecutionActionResult[] = [];
    let overallSuccess = true;

    let hasPriorFailure = false;

    for (const action of plan.intents) {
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
        const noteFields = parseNoteFields(
          fields as Record<string, string>,
        );
        if (noteFields.error)
          return {
            intentId: action.intentId,
            success: false,
            error: noteFields.error,
          };
        const { plainLongText } = fields as Record<string, string>;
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
        const noteFields = parseNoteFields(
          fields as Record<string, string>,
        );
        if (noteFields.error)
          return {
            intentId: action.intentId,
            success: false,
            error: noteFields.error,
          };
        const { plainLongText } = fields as Record<string, string>;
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
        const noteFields = parseNoteFields(
          fields as Record<string, string>,
        );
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
