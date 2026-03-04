import { describe, it, expect, vi } from 'vitest';

vi.mock('../../config/environment.js', () => ({
  env: {
    ANTHROPIC_API_KEY: 'test',
    ANTHROPIC_MODEL: 'test',
    AGENT_CONFIDENCE_THRESHOLD: 0.6,
  },
}));
vi.mock('../../db/index.js', () => ({ db: null }));

import { PlanBuilder } from './PlanBuilder.js';

describe('PlanBuilder', () => {
  const builder = new PlanBuilder();

  it('builds a plan for a read intent (no approval)', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'GET_PURCHASE_ORDER',
          confidence: 0.95,
          extractedFields: { poNumber: '4500000001' },
        },
        resolvedEntities: [],
      },
    ]);

    expect(plan.planId).toMatch(/^plan_/);
    expect(plan.requiresApproval).toBe(false);
    expect(plan.intents).toHaveLength(1);
    expect(plan.intents[0].apiCall.method).toBe('GET');
    expect(plan.intents[0].apiCall.path).toBe(
      '/sap/purchase-orders/4500000001',
    );
  });

  it('builds a plan for a write intent (requires approval)', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500000001',
            itemIdentifier: 'forks',
            itemId: '00010',
            quantity: 44,
          },
        },
        resolvedEntities: [
          {
            originalValue: 'forks',
            resolvedValue: '00010',
            resolvedLabel: 'Item 00010 — Forks',
            confidence: 'exact',
          },
        ],
      },
    ]);

    expect(plan.requiresApproval).toBe(true);
    expect(plan.intents[0].apiCall.path).toBe(
      '/sap/purchase-orders/4500000001/items/00010',
    );
    expect(plan.intents[0].apiCall.body).toEqual({ quantity: 44 });
  });

  it('sorts reads before writes in multi-intent plans', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500000001',
            itemId: '00010',
            quantity: 44,
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'GET_PURCHASE_ORDER',
          confidence: 0.95,
          extractedFields: { poNumber: '4500000001' },
        },
        resolvedEntities: [],
      },
    ]);

    expect(plan.intents[0].intentId).toBe('GET_PURCHASE_ORDER');
    expect(plan.intents[1].intentId).toBe('UPDATE_PO_ITEM');
  });

  it('flags delete operations as risky', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'DELETE_PURCHASE_ORDER',
          confidence: 0.95,
          extractedFields: { poNumber: '4500000001' },
        },
        resolvedEntities: [],
      },
    ]);

    expect(plan.requiresApproval).toBe(true);
    expect(plan.intents[0].risks).toContain('This is a destructive operation');
  });

  it('consolidates multiple DELETE_PO_ITEM intents for same PO into batch', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'DELETE_PO_ITEM',
          confidence: 0.95,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '20',
            itemId: '20',
          },
        },
        resolvedEntities: [
          {
            originalValue: '20',
            resolvedValue: '00020',
            resolvedLabel: 'Item 20 — BKR-300 Handle Bars',
            confidence: 'high',
            entityType: 'purchaseOrderItem',
          },
        ],
      },
      {
        intent: {
          intentId: 'DELETE_PO_ITEM',
          confidence: 0.95,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '30',
            itemId: '30',
          },
        },
        resolvedEntities: [
          {
            originalValue: '30',
            resolvedValue: '00030',
            resolvedLabel: 'Item 30 — BKR-300 Seat',
            confidence: 'high',
            entityType: 'purchaseOrderItem',
          },
        ],
      },
    ]);

    expect(plan.intents).toHaveLength(1);
    expect(plan.intents[0].intentId).toBe('BATCH_DELETE_PO_ITEMS');
    expect(plan.intents[0].apiCall.method).toBe('POST');
    expect(plan.intents[0].apiCall.path).toBe(
      '/sap/purchase-orders/4500002155/items/batch-delete',
    );
    expect(plan.intents[0].apiCall.body).toEqual({ items: ['20', '30'] });
    expect(plan.intents[0].resolvedEntities).toHaveLength(2);
    expect(plan.intents[0].description).toContain('Handle Bars');
    expect(plan.intents[0].description).toContain('Seat');
    expect(plan.intents[0].risks).toContain(
      'This is a destructive operation',
    );
    expect(plan.requiresApproval).toBe(true);
  });

  it('consolidates multiple UPDATE_PO_ITEM intents for same PO into batch', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '20',
            itemId: '20',
            quantity: 75,
          },
        },
        resolvedEntities: [
          {
            originalValue: '20',
            resolvedValue: '00020',
            resolvedLabel: 'Item 20 — Handle Bars',
            confidence: 'high',
            entityType: 'purchaseOrderItem',
          },
        ],
      },
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '30',
            itemId: '30',
            plant: '1710',
          },
        },
        resolvedEntities: [
          {
            originalValue: '30',
            resolvedValue: '00030',
            resolvedLabel: 'Item 30 — Seat',
            confidence: 'high',
            entityType: 'purchaseOrderItem',
          },
        ],
      },
    ]);

    expect(plan.intents).toHaveLength(1);
    expect(plan.intents[0].intentId).toBe('BATCH_UPDATE_PO_ITEMS');
    expect(plan.intents[0].apiCall.method).toBe('POST');
    expect(plan.intents[0].apiCall.path).toBe(
      '/sap/purchase-orders/4500002155/items/batch-update',
    );
    const body = plan.intents[0].apiCall.body as {
      items: Array<Record<string, unknown>>;
    };
    expect(body.items).toHaveLength(2);
    expect(body.items[0]).toEqual({ itemNumber: '20', quantity: 75 });
    expect(body.items[1]).toEqual({ itemNumber: '30', plant: '1710' });
    expect(plan.intents[0].resolvedEntities).toHaveLength(2);
  });

  it('does not consolidate UPDATE_PO_ITEM with deliveryDate', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            itemId: '20',
            quantity: 75,
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            itemId: '30',
            deliveryDate: '2026-04-15',
          },
        },
        resolvedEntities: [],
      },
    ]);

    // Item 20 (no deliveryDate) stays as standalone since only 1 eligible
    // Item 30 (deliveryDate) stays as standalone
    expect(plan.intents).toHaveLength(2);
    expect(plan.intents.every((a) => a.intentId === 'UPDATE_PO_ITEM')).toBe(
      true,
    );
  });

  it('does not consolidate single DELETE_PO_ITEM', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'DELETE_PO_ITEM',
          confidence: 0.95,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '20',
            itemId: '20',
          },
        },
        resolvedEntities: [],
      },
    ]);

    expect(plan.intents).toHaveLength(1);
    expect(plan.intents[0].intentId).toBe('DELETE_PO_ITEM');
    expect(plan.intents[0].apiCall.method).toBe('DELETE');
  });

  it('falls back to standalone deletes when an item path has no numeric ID', () => {
    // Simulate a hallucinated alphanumeric item ID that produces a path
    // like /items/ABC — the regex won't match, so consolidation should
    // bail out and keep both actions standalone.
    const plan = builder.build([
      {
        intent: {
          intentId: 'DELETE_PO_ITEM',
          confidence: 0.95,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '10',
            itemId: '10',
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'DELETE_PO_ITEM',
          confidence: 0.95,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: 'ABC',
            itemId: 'ABC', // non-numeric — path will be /items/ABC
          },
        },
        resolvedEntities: [],
      },
    ]);

    // Should NOT consolidate — both remain standalone DELETE_PO_ITEM
    const deleteActions = plan.intents.filter(
      (a) => a.intentId === 'DELETE_PO_ITEM',
    );
    expect(deleteActions).toHaveLength(2);
    expect(plan.intents.find((a) => a.intentId === 'BATCH_DELETE_PO_ITEMS')).toBeUndefined();
  });

  it('falls back to standalone updates when an item path has no numeric ID', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '10',
            itemId: '10',
            quantity: 50,
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: 'XYZ',
            itemId: 'XYZ', // non-numeric
            quantity: 20,
          },
        },
        resolvedEntities: [],
      },
    ]);

    const updateActions = plan.intents.filter(
      (a) => a.intentId === 'UPDATE_PO_ITEM',
    );
    expect(updateActions).toHaveLength(2);
    expect(plan.intents.find((a) => a.intentId === 'BATCH_UPDATE_PO_ITEMS')).toBeUndefined();
  });

  it('preserves correct order on fallback when deletes are interleaved with other actions', () => {
    // Regression: fallback used firstIndex + j which is wrong when
    // another action type sits between the grouped deletes.
    // Input (after category sort): [UPDATE_HEADER, DELETE(item10), DELETE(itemABC)]
    // DELETE group has indices 1 and 2 (not consecutive from 0).
    // itemABC is non-numeric so extraction fails → fallback.
    // The fallback must place them at their real indices (1 and 2),
    // not at firstIndex+0=1 and firstIndex+1=2 (which happens to be
    // correct here, but would be wrong if the interleaving were different).
    const plan = builder.build([
      {
        intent: {
          intentId: 'UPDATE_PO_HEADER',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            paymentTerms: 'NT30',
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'DELETE_PO_ITEM',
          confidence: 0.95,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '10',
            itemId: '10',
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'DELETE_PO_ITEM',
          confidence: 0.95,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: 'ABC',
            itemId: 'ABC',
          },
        },
        resolvedEntities: [],
      },
    ]);

    // After category sort: UPDATE (cat 2) before DELETEs (cat 3)
    // Extraction fails → both deletes kept standalone
    // Order must be: [UPDATE_HEADER, DELETE(10), DELETE(ABC)]
    const ids = plan.intents.map((a) => a.intentId);
    expect(ids).toEqual([
      'UPDATE_PO_HEADER',
      'DELETE_PO_ITEM',
      'DELETE_PO_ITEM',
    ]);
    // Verify the items are in the right order
    expect(plan.intents[1].apiCall.path).toContain('/items/10');
    expect(plan.intents[2].apiCall.path).toContain('/items/ABC');
  });

  it('preserves correct order on fallback when updates are interleaved with other actions', () => {
    // Same interleaving bug for updates: a DELETE sits between two
    // UPDATE_PO_ITEM actions for the same PO, one with non-numeric ID.
    const plan = builder.build([
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '10',
            itemId: '10',
            quantity: 50,
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'DELETE_PO_ITEM',
          confidence: 0.95,
          extractedFields: {
            poNumber: '4500009999',
            itemIdentifier: '30',
            itemId: '30',
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: 'XYZ',
            itemId: 'XYZ',
            quantity: 20,
          },
        },
        resolvedEntities: [],
      },
    ]);

    // After category sort: updates (2) before deletes (3)
    // → sorted: [UPDATE(10), UPDATE(XYZ), DELETE(30)]
    // Extraction fails for updates → both kept standalone
    // Order must be: [UPDATE(10), UPDATE(XYZ), DELETE(30)]
    const ids = plan.intents.map((a) => a.intentId);
    expect(ids).toEqual([
      'UPDATE_PO_ITEM',
      'UPDATE_PO_ITEM',
      'DELETE_PO_ITEM',
    ]);
    expect(plan.intents[0].apiCall.path).toContain('/items/10');
    expect(plan.intents[1].apiCall.path).toContain('/items/XYZ');
  });

  it('strips restricted fields from plan body', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500000001',
            itemIdentifier: 'forks',
            itemId: '00010',
            quantity: 44,
            netPrice: 99.99, // restricted — should be stripped
          },
        },
        resolvedEntities: [
          {
            originalValue: 'forks',
            resolvedValue: '00010',
            resolvedLabel: 'Item 00010 — Forks',
            confidence: 'exact',
          },
        ],
      },
    ]);

    expect(plan.intents[0].apiCall.body).toEqual({ quantity: 44 });
    expect(plan.intents[0].apiCall.body).not.toHaveProperty('netPrice');
  });

  it('passes non-restricted fields through normally', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500000001',
            itemId: '00010',
            quantity: 75,
            plant: '1710',
            description: 'Updated forks',
          },
        },
        resolvedEntities: [],
      },
    ]);

    expect(plan.intents[0].apiCall.body).toEqual({
      quantity: 75,
      plant: '1710',
      description: 'Updated forks',
    });
  });

  it('preserves relative order when consolidating deletes among other actions', () => {
    // Regression: batch groups were appended to the end, breaking ordering.
    // Plan: [DELETE_ITEM_A, UPDATE_HEADER, DELETE_ITEM_B]
    // After sort (reads→writes→deletes): deletes come last anyway, but the
    // header update should stay between them if the category sort places it
    // before deletes.  With same-PO deletes the batch should land where the
    // first delete was — NOT after the header update.
    const plan = builder.build([
      {
        intent: {
          intentId: 'DELETE_PO_ITEM',
          confidence: 0.95,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '10',
            itemId: '10',
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'UPDATE_PO_HEADER',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            paymentTerms: 'NT30',
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'DELETE_PO_ITEM',
          confidence: 0.95,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '20',
            itemId: '20',
          },
        },
        resolvedEntities: [],
      },
    ]);

    // After category sort: UPDATE_HEADER (update=2) before DELETEs (delete=3)
    // After consolidation: [UPDATE_HEADER, BATCH_DELETE]
    // The batch delete should come AFTER the header update (preserving the
    // position of the first delete relative to non-delete actions).
    const ids = plan.intents.map((a) => a.intentId);
    expect(ids).toEqual(['UPDATE_PO_HEADER', 'BATCH_DELETE_PO_ITEMS']);
  });

  it('preserves relative order when consolidating updates among other actions', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '10',
            itemId: '10',
            quantity: 50,
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'DELETE_PO_ITEM',
          confidence: 0.95,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '30',
            itemId: '30',
          },
        },
        resolvedEntities: [],
      },
      {
        intent: {
          intentId: 'UPDATE_PO_ITEM',
          confidence: 0.9,
          extractedFields: {
            poNumber: '4500002155',
            itemIdentifier: '20',
            itemId: '20',
            plant: '1710',
          },
        },
        resolvedEntities: [],
      },
    ]);

    // After category sort: updates (2) before deletes (3)
    // Consolidation should produce [BATCH_UPDATE, DELETE_PO_ITEM]
    // NOT [DELETE_PO_ITEM, BATCH_UPDATE] (the old buggy order)
    const ids = plan.intents.map((a) => a.intentId);
    expect(ids).toEqual(['BATCH_UPDATE_PO_ITEMS', 'DELETE_PO_ITEM']);
  });

  it('generates a summary from action descriptions', () => {
    const plan = builder.build([
      {
        intent: {
          intentId: 'GET_PURCHASE_ORDER',
          confidence: 0.95,
          extractedFields: { poNumber: '4500000001' },
        },
        resolvedEntities: [],
      },
    ]);

    expect(plan.summary).toContain('PO 4500000001');
  });
});
