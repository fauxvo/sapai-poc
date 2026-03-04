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
