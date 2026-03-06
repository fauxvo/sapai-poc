import {
  ENTITY_TYPE_TO_FIELD,
  type ParsedIntent,
  type ExecutionPlan,
  type PlannedAction,
  type ResolvedEntity,
} from '@sapai-poc/shared';
import { intentMap } from './intents/registry.js';

/**
 * Extract the item ID from every action's path. Returns null if ANY action
 * fails extraction — callers should fall back to keeping actions standalone
 * rather than silently dropping items from a batch.
 */
function extractItemIds(actions: PlannedAction[]): string[] | null {
  const ids: string[] = [];
  for (const action of actions) {
    const match = action.apiCall.path.match(/\/items\/(\d+)/);
    if (!match) return null;
    ids.push(match[1]);
  }
  return ids;
}

export class PlanBuilder {
  build(
    intents: Array<{
      intent: ParsedIntent;
      resolvedEntities: ResolvedEntity[];
    }>,
  ): ExecutionPlan {
    const actions: PlannedAction[] = [];
    let requiresApproval = false;

    // Sort: reads first, then writes (per spec Section 7.2)
    const sorted = [...intents].sort((a, b) => {
      const catA = intentMap.get(a.intent.intentId)?.category ?? 'read';
      const catB = intentMap.get(b.intent.intentId)?.category ?? 'read';
      const order = { read: 0, create: 1, update: 2, delete: 3 };
      return (order[catA] ?? 0) - (order[catB] ?? 0);
    });

    for (const { intent, resolvedEntities } of sorted) {
      const definition = intentMap.get(intent.intentId);
      if (!definition) continue;

      // Determine if this action needs approval
      const needsApproval =
        definition.confirmation === 'always' ||
        (definition.confirmation === 'write_only' &&
          definition.category !== 'read');

      if (needsApproval) {
        requiresApproval = true;
      }

      // Build API call path with substitutions
      let path = definition.apiEndpoint.path;
      const fields = intent.extractedFields;

      for (const param of definition.apiEndpoint.pathParams) {
        const value = String(fields[param] ?? fields.itemId ?? '');
        path = path.replace(`{${param}}`, value);
      }

      // Build request body (non-path fields for write operations)
      let body: Record<string, unknown> | undefined;
      if (
        definition.apiEndpoint.method !== 'GET' &&
        definition.apiEndpoint.method !== 'DELETE'
      ) {
        body = {};
        for (const field of [
          ...definition.requiredFields,
          ...definition.optionalFields,
        ]) {
          if (
            definition.apiEndpoint.pathParams.includes(field.name) ||
            field.name === 'itemIdentifier' ||
            field.restricted
          ) {
            continue;
          }
          if (fields[field.name] !== undefined) {
            body[field.name] = fields[field.name];
          }
        }
      }

      // For UPDATE_PO_ITEM with deliveryDate: inject the actual schedule line
      // number from entity resolution metadata so the Executor targets the
      // correct schedule line (instead of assuming '0001').
      if (
        intent.intentId === 'UPDATE_PO_ITEM' &&
        body?.deliveryDate !== undefined
      ) {
        const itemEntity = resolvedEntities.find(
          (e) => e.entityType === 'purchaseOrderItem',
        );
        const slNum = itemEntity?.metadata?.scheduleLineNumber;
        if (slNum) {
          body.scheduleLineNumber = slNum;
        }
      }

      // Generate human-readable description
      const description = this.buildDescription(
        intent,
        resolvedEntities,
        definition.description,
      );

      // Assess risks
      const risks = this.assessRisks(intent, definition.category);

      actions.push({
        intentId: intent.intentId,
        description,
        apiCall: {
          method: definition.apiEndpoint.method,
          path,
          body,
        },
        resolvedEntities,
        risks,
      });
    }

    // Consolidate: merge same-PO batch-eligible actions into single calls
    const afterDeletes = this.consolidateDeleteItems(actions);
    const consolidated = this.consolidateUpdateItems(afterDeletes);

    const planId = `plan_${crypto.randomUUID().slice(0, 8)}`;
    const summary = consolidated.map((a) => a.description).join('; ');

    return {
      planId,
      createdAt: new Date().toISOString(),
      intents: consolidated,
      requiresApproval,
      summary,
    };
  }

  /**
   * Merges multiple DELETE_PO_ITEM actions targeting the same PO into a
   * single BATCH_DELETE_PO_ITEMS action that uses the batch-delete endpoint.
   * Single-item deletes are left as-is.
   */
  private consolidateDeleteItems(actions: PlannedAction[]): PlannedAction[] {
    type IndexedAction = { originalIndex: number; action: PlannedAction };
    // Group DELETE_PO_ITEM actions by PO number, tracking each action's
    // original position so fallback and batch placement are correct even
    // when other action types are interleaved.
    const deleteGroups = new Map<string, IndexedAction[]>();
    const indexed: IndexedAction[] = [];

    for (let i = 0; i < actions.length; i++) {
      const action = actions[i];
      if (action.intentId === 'DELETE_PO_ITEM') {
        const poMatch = action.apiCall.path.match(
          /\/purchase-orders\/(\d+)/,
        );
        const poNumber = poMatch?.[1];
        if (poNumber) {
          const existing = deleteGroups.get(poNumber);
          if (existing) {
            existing.push({ originalIndex: i, action });
          } else {
            deleteGroups.set(poNumber, [{ originalIndex: i, action }]);
          }
          continue;
        }
      }
      indexed.push({ originalIndex: i, action });
    }

    // Merge groups of ≥2 into batch actions; keep singles as-is
    for (const [poNumber, group] of deleteGroups) {
      if (group.length === 1) {
        indexed.push(group[0]);
        continue;
      }

      // Validate every action in the group has an extractable item ID.
      // If any extraction fails, keep them all as standalone actions to
      // avoid silent item-ID loss and index-shifted batch responses.
      const groupActions = group.map((g) => g.action);
      const extracted = extractItemIds(groupActions);
      if (!extracted) {
        indexed.push(...group);
        continue;
      }

      const allEntities: ResolvedEntity[] = [];
      const itemLabels: string[] = [];

      for (let j = 0; j < group.length; j++) {
        const action = group[j].action;
        allEntities.push(...action.resolvedEntities);

        const itemEntity = action.resolvedEntities.find(
          (e) => e.entityType === 'purchaseOrderItem',
        );
        itemLabels.push(
          itemEntity?.resolvedLabel ?? `Item ${extracted[j]}`,
        );
      }

      indexed.push({
        originalIndex: group[0].originalIndex,
        action: {
          intentId: 'BATCH_DELETE_PO_ITEMS',
          description: `Delete ${itemLabels.join(', ')} from PO ${poNumber}`,
          apiCall: {
            method: 'POST',
            path: `/sap/purchase-orders/${poNumber}/items/batch-delete`,
            body: { items: extracted },
          },
          resolvedEntities: allEntities,
          risks: ['This is a destructive operation'],
        },
      });
    }

    return indexed
      .sort((a, b) => a.originalIndex - b.originalIndex)
      .map((e) => e.action);
  }

  /**
   * Merges multiple UPDATE_PO_ITEM actions targeting the same PO into a
   * single BATCH_UPDATE_PO_ITEMS action. Only consolidates item-level field
   * updates — actions that include deliveryDate are left as standalone
   * (delivery date lives on the schedule line and needs separate handling).
   */
  private consolidateUpdateItems(actions: PlannedAction[]): PlannedAction[] {
    type IndexedAction = { originalIndex: number; action: PlannedAction };
    const updateGroups = new Map<string, IndexedAction[]>();
    const indexed: IndexedAction[] = [];

    for (let i = 0; i < actions.length; i++) {
      const action = actions[i];
      if (
        action.intentId === 'UPDATE_PO_ITEM' &&
        !action.apiCall.body?.deliveryDate
      ) {
        const poMatch = action.apiCall.path.match(
          /\/purchase-orders\/(\d+)/,
        );
        const poNumber = poMatch?.[1];
        if (poNumber) {
          const existing = updateGroups.get(poNumber);
          if (existing) {
            existing.push({ originalIndex: i, action });
          } else {
            updateGroups.set(poNumber, [{ originalIndex: i, action }]);
          }
          continue;
        }
      }
      indexed.push({ originalIndex: i, action });
    }

    for (const [poNumber, group] of updateGroups) {
      if (group.length === 1) {
        indexed.push(group[0]);
        continue;
      }

      // Validate every action in the group has an extractable item ID.
      // If any extraction fails, keep them all as standalone actions to
      // avoid silent item-ID loss and index-shifted batch responses.
      const groupActions = group.map((g) => g.action);
      const extracted = extractItemIds(groupActions);
      if (!extracted) {
        indexed.push(...group);
        continue;
      }

      // Only these fields are valid in BatchUpdateItemInputSchema
      const BATCH_ITEM_FIELDS = ['quantity', 'plant', 'description'] as const;

      const items: Array<Record<string, unknown>> = [];
      const allEntities: ResolvedEntity[] = [];
      const itemDescriptions: string[] = [];

      for (let j = 0; j < group.length; j++) {
        const action = group[j].action;
        const body = action.apiCall.body ?? {};
        const filtered: Record<string, unknown> = {
          itemNumber: extracted[j],
        };
        for (const key of BATCH_ITEM_FIELDS) {
          if (body[key] !== undefined) filtered[key] = body[key];
        }
        items.push(filtered);
        allEntities.push(...action.resolvedEntities);
        itemDescriptions.push(action.description);
      }

      indexed.push({
        originalIndex: group[0].originalIndex,
        action: {
          intentId: 'BATCH_UPDATE_PO_ITEMS',
          description: itemDescriptions.join('; '),
          apiCall: {
            method: 'POST',
            path: `/sap/purchase-orders/${poNumber}/items/batch-update`,
            body: { items },
          },
          resolvedEntities: allEntities,
          risks: [],
        },
      });
    }

    return indexed
      .sort((a, b) => a.originalIndex - b.originalIndex)
      .map((e) => e.action);
  }

  private buildDescription(
    intent: ParsedIntent,
    resolvedEntities: ResolvedEntity[],
    fallback: string,
  ): string {
    const fields = intent.extractedFields;
    const poNumber = fields.poNumber ? `PO ${fields.poNumber}` : '';

    // Find the resolved item entity specifically (not the PO entity)
    const itemEntity = resolvedEntities.find(
      (e) =>
        e.entityType === 'purchaseOrderItem' &&
        (e.confidence === 'exact' || e.confidence === 'high'),
    );
    const itemLabel =
      itemEntity?.resolvedLabel ?? `item ${fields.itemIdentifier ?? '?'}`;

    switch (intent.intentId) {
      case 'GET_PURCHASE_ORDER':
        return `Retrieve ${poNumber}`;
      case 'LIST_PURCHASE_ORDERS':
        return 'List purchase orders';
      case 'GET_PO_ITEMS':
        return `List items on ${poNumber}`;
      case 'GET_PO_ITEM':
        return `Get ${itemLabel} on ${poNumber}`;
      case 'UPDATE_PO_ITEM': {
        const changes = [];
        if (fields.quantity !== undefined)
          changes.push(`quantity to ${fields.quantity}`);
        if (fields.plant !== undefined)
          changes.push(`plant to ${fields.plant}`);
        if (fields.deliveryDate !== undefined)
          changes.push(`delivery date to ${fields.deliveryDate}`);
        const changeStr = changes.length > 0 ? changes.join(', ') : 'fields';
        return `Update ${changeStr} on ${itemLabel} of ${poNumber}`;
      }
      case 'UPDATE_PO_HEADER': {
        const changeDescriptions: string[] = [];
        const coveredFields = new Set<string>();

        for (const entity of resolvedEntities) {
          if (entity.entityType === 'purchaseOrder') continue;
          // Skip ambiguous/low — resolvedValue wasn't written to updatedFields,
          // so showing it in the description contradicts the actual request body.
          if (
            entity.confidence === 'ambiguous' ||
            entity.confidence === 'low'
          )
            continue;
          const fieldName = entity.entityType
            ? ENTITY_TYPE_TO_FIELD[entity.entityType]
            : null;
          if (!fieldName) continue;
          coveredFields.add(fieldName);

          const from = entity.metadata?.currentValue
            ? String(entity.metadata.currentValue)
            : null;
          const to = entity.resolvedValue;
          if (from && to) {
            changeDescriptions.push(`${fieldName} ${from} → ${to}`);
          } else if (to) {
            changeDescriptions.push(`${fieldName} to ${to}`);
          }
        }

        for (const k of Object.keys(fields)) {
          if (k === 'poNumber' || coveredFields.has(k)) continue;
          changeDescriptions.push(`${k} to ${String(fields[k])}`);
        }

        const desc =
          changeDescriptions.length > 0
            ? changeDescriptions.join(', ')
            : 'fields';
        return `Update ${desc} on ${poNumber}`;
      }
      case 'CREATE_PURCHASE_ORDER':
        return `Create new purchase order`;
      case 'ADD_PO_ITEM':
        return `Add item to ${poNumber}`;
      case 'DELETE_PURCHASE_ORDER':
        return `Delete ${poNumber}`;
      case 'DELETE_PO_ITEM':
        return `Delete ${itemLabel} from ${poNumber}`;
      default:
        return fallback;
    }
  }

  private assessRisks(intent: ParsedIntent, category: string): string[] {
    const risks: string[] = [];

    if (category === 'delete') {
      risks.push('This is a destructive operation');
    }
    if (
      intent.intentId === 'CREATE_PURCHASE_ORDER' &&
      intent.extractedFields.items
    ) {
      risks.push('A new purchase order will be created in SAP');
    }

    return risks;
  }
}
