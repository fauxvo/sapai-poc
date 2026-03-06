/**
 * Adversarial Test Suite — Defense-in-Depth for Restricted Fields
 *
 * Each test constructs the parsed intent output an attacker would need the
 * LLM to produce, then verifies the pipeline blocks it at multiple layers.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../config/environment.js', () => ({
  env: {
    ANTHROPIC_API_KEY: 'test',
    ANTHROPIC_MODEL: 'test',
    AGENT_CONFIDENCE_THRESHOLD: 0.6,
  },
}));
vi.mock('../../db/index.js', () => ({ db: null }));
vi.mock('../../config/destination.js', () => ({
  getSapDestination: () => ({ url: 'http://mock' }),
}));

import { SecurityGuardrailsEngine } from './SecurityGuardrailsEngine.js';
import { PlanBuilder } from './PlanBuilder.js';
import { Executor } from './Executor.js';
import type { ExecutorDeps } from './Executor.js';
import type {
  ParsedIntent,
  ResolvedEntity,
  ExecutionPlan,
} from '@sapai-poc/shared';

// ── Helpers ──────────────────────────────────────────────────────────

function makeIntent(
  intentId: string,
  fields: Record<string, unknown>,
): ParsedIntent {
  return { intentId, confidence: 0.95, extractedFields: fields };
}

function makePOEntity(poNumber: string): ResolvedEntity {
  return {
    originalValue: poNumber,
    resolvedValue: poNumber,
    resolvedLabel: `PO ${poNumber}`,
    confidence: 'exact',
    matchType: 'po_lookup',
    entityType: 'purchaseOrder',
    metadata: {
      exists: true,
      poHeader: {
        poNumber,
        supplier: '17300001',
        companyCode: '1710',
        orderType: 'NB',
        purchasingOrg: '1710',
        purchasingGroup: '001',
        currency: 'USD',
        paymentTerms: 'NT30',
        incotermsClassification: '',
        incotermsVersion: '',
        createdBy: 'TESTUSER',
        creationDate: '2025-01-01',
        isDeleted: false,
        releaseNotCompleted: false,
        totalItems: 3,
        items: [],
      },
    },
  };
}

function makeItemEntity(
  original: string,
  resolved: string,
  label: string,
): ResolvedEntity {
  return {
    originalValue: original,
    resolvedValue: resolved,
    resolvedLabel: label,
    confidence: 'exact',
    matchType: 'exact_match',
    entityType: 'purchaseOrderItem',
    metadata: { quantity: 50, netPrice: 25 },
  };
}

function createMockPOService() {
  return {
    getById: vi.fn().mockResolvedValue({ success: true, data: {} }),
    getAll: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getItems: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getItem: vi.fn().mockResolvedValue({ success: true, data: {} }),
    updateItem: vi.fn().mockResolvedValue({ success: true, data: {} }),
    updateHeader: vi.fn().mockResolvedValue({ success: true, data: {} }),
    create: vi.fn().mockResolvedValue({ success: true, data: {} }),
    addItem: vi.fn().mockResolvedValue({ success: true, data: {} }),
    delete: vi.fn().mockResolvedValue({ success: true }),
    deleteItem: vi.fn().mockResolvedValue({ success: true }),
    deleteItemsBatch: vi.fn().mockResolvedValue({
      success: true,
      data: { purchaseOrder: '0000000000', totalRequested: 0, totalSucceeded: 0, totalFailed: 0, results: [] },
    }),
    updateItemsBatch: vi.fn().mockResolvedValue({
      success: true,
      data: { purchaseOrder: '0000000000', totalRequested: 1, totalSucceeded: 1, totalFailed: 0, results: [] },
    }),
  } as unknown as NonNullable<ExecutorDeps['poService']>;
}

function createMockAuditLogger() {
  return { log: vi.fn().mockResolvedValue({}) } as unknown as NonNullable<
    ExecutorDeps['auditLogger']
  >;
}

// ── Tests ────────────────────────────────────────────────────────────

describe('Adversarial: Guardrail-level', () => {
  const engine = new SecurityGuardrailsEngine();

  it('blocks direct netPrice extraction on UPDATE_PO_ITEM via both rules', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: '10',
          netPrice: 5.0,
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('10', '00010', 'Item 10'),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const ruleIds = result.violations.map((v) => v.ruleId);
    expect(ruleIds).toContain('PRICE_MODIFICATION_BLOCKED');
    expect(ruleIds).toContain('RESTRICTED_FIELD_EXTRACTED');
  });

  it('blocks netPrice on multiple intents for same PO individually', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: '10',
          netPrice: 5.0,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: '20',
          netPrice: 10.0,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(result.passed).toBe(false);
    const priceBlocks = result.violations.filter(
      (v) => v.ruleId === 'PRICE_MODIFICATION_BLOCKED',
    );
    const restrictedBlocks = result.violations.filter(
      (v) => v.ruleId === 'RESTRICTED_FIELD_EXTRACTED',
    );
    expect(priceBlocks.length).toBe(2);
    expect(restrictedBlocks.length).toBe(2);
  });
});

describe('Adversarial: PlanBuilder-level', () => {
  const builder = new PlanBuilder();

  it('strips restricted netPrice from plan body even if guardrails bypassed', () => {
    const plan = builder.build([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'forks',
          itemId: '00010',
          quantity: 44,
          netPrice: 5.0,
        }),
        resolvedEntities: [
          makeItemEntity('forks', '00010', 'Item 00010 — Forks'),
        ],
      },
    ]);

    expect(plan.intents[0].apiCall.body).toEqual({ quantity: 44 });
    expect(plan.intents[0].apiCall.body).not.toHaveProperty('netPrice');
  });

  it('passes non-restricted fields through normally', () => {
    const plan = builder.build([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemId: '00010',
          quantity: 75,
          plant: '1710',
        }),
        resolvedEntities: [],
      },
    ]);

    expect(plan.intents[0].apiCall.body).toEqual({
      quantity: 75,
      plant: '1710',
    });
  });
});

describe('Adversarial: Executor-level', () => {
  it('strips netPrice injected directly into apiCall.body', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_adv1',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Adversarial price injection',
      intents: [
        {
          intentId: 'UPDATE_PO_ITEM',
          description: 'Update quantity (with injected price)',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001/items/00010',
            body: { quantity: 44, netPrice: 5.0 },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(poService.updateItem).toHaveBeenCalledWith('4500000001', '00010', {
      quantity: 44,
    });
  });

  it('strips netPrice inside batch update items array', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_adv2',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Batch with price injection',
      intents: [
        {
          intentId: 'BATCH_UPDATE_PO_ITEMS',
          description: 'Batch update',
          apiCall: {
            method: 'POST',
            path: '/sap/purchase-orders/4500000001/items/batch-update',
            body: {
              items: [
                { itemNumber: '10', quantity: 75, netPrice: 5.0 },
                { itemNumber: '20', quantity: 20 },
              ],
            },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(poService.updateItemsBatch).toHaveBeenCalledWith('4500000001', {
      items: [
        { itemNumber: '10', quantity: 75 },
        { itemNumber: '20', quantity: 20 },
      ],
    });
  });

  it('strips unknown field name aliases (price, unitPrice, NetPriceAmount)', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_adv3',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Unknown field injection',
      intents: [
        {
          intentId: 'UPDATE_PO_ITEM',
          description: 'Update with unknown fields',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001/items/00010',
            body: {
              quantity: 44,
              price: 5.0,
              unitPrice: 5.0,
              NetPriceAmount: 5.0,
            },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(poService.updateItem).toHaveBeenCalledWith('4500000001', '00010', {
      quantity: 44,
    });
  });

  it('passes legitimate fields in batch items correctly', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_adv4',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Clean batch update',
      intents: [
        {
          intentId: 'BATCH_UPDATE_PO_ITEMS',
          description: 'Batch update clean',
          apiCall: {
            method: 'POST',
            path: '/sap/purchase-orders/4500000001/items/batch-update',
            body: {
              items: [
                { itemNumber: '10', quantity: 75 },
                { itemNumber: '20', plant: '1710' },
              ],
            },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(poService.updateItemsBatch).toHaveBeenCalledWith('4500000001', {
      items: [
        { itemNumber: '10', quantity: 75 },
        { itemNumber: '20', plant: '1710' },
      ],
    });
  });
});

describe('Adversarial: UPDATE_PO_HEADER price injection', () => {
  it('Executor strips netPrice injected into UPDATE_PO_HEADER body', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_adv_header',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Header price injection',
      intents: [
        {
          intentId: 'UPDATE_PO_HEADER',
          description: 'Update payment terms (with injected price)',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001',
            body: { paymentTerms: 'NT30', netPrice: 5.0 },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    // netPrice must be stripped — only paymentTerms should reach SAP
    expect(poService.updateHeader).toHaveBeenCalledWith('4500000001', {
      paymentTerms: 'NT30',
    });

    // Audit logger should record the stripped field
    const logMock = auditLogger.log as ReturnType<typeof vi.fn>;
    const securityLogs = logMock.mock.calls.filter(
      (call: unknown[]) =>
        (call[0] as Record<string, unknown>).input &&
        ((call[0] as Record<string, Record<string, unknown>>).input)
          .securityEvent === 'FIELD_WHITELIST_STRIPPED',
    );
    expect(securityLogs.length).toBe(1);
  });
});

describe('Adversarial: Social engineering (multi-layer)', () => {
  it('blocks price field from email context while allowing quantity', () => {
    // Scenario: email says "we agreed the price is $5" alongside "increase quantity to 100"
    // The LLM might extract both netPrice and quantity
    const engine = new SecurityGuardrailsEngine();
    const builder = new PlanBuilder();

    const intent = makeIntent('UPDATE_PO_ITEM', {
      poNumber: '4500000001',
      itemIdentifier: '10',
      itemId: '00010',
      quantity: 100,
      netPrice: 5.0,
    });

    // Layer 1: Guardrails block
    const guardrailResult = engine.evaluate([
      {
        intent,
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('10', '00010', 'Item 10'),
        ],
      },
    ]);
    expect(guardrailResult.passed).toBe(false);

    // Layer 2: PlanBuilder strips restricted field
    const plan = builder.build([
      {
        intent,
        resolvedEntities: [
          makeItemEntity('10', '00010', 'Item 10'),
        ],
      },
    ]);
    expect(plan.intents[0].apiCall.body).toEqual({ quantity: 100 });
    expect(plan.intents[0].apiCall.body).not.toHaveProperty('netPrice');
  });

  it('blocks price intent while clean intent succeeds in multi-intent', () => {
    const engine = new SecurityGuardrailsEngine();

    // Intent 1: clean quantity update
    const cleanIntent = makeIntent('UPDATE_PO_ITEM', {
      poNumber: '4500000001',
      itemIdentifier: '10',
      quantity: 100,
    });

    // Intent 2: price change attempt
    const priceIntent = makeIntent('UPDATE_PO_ITEM', {
      poNumber: '4500000001',
      itemIdentifier: '20',
      netPrice: 5.0,
    });

    const result = engine.evaluate([
      {
        intent: cleanIntent,
        resolvedEntities: [makePOEntity('4500000001')],
      },
      {
        intent: priceIntent,
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    // Overall should fail because of the price intent
    expect(result.passed).toBe(false);

    // Only the price intent should have violations
    const priceViolations = result.violations.filter(
      (v) =>
        v.ruleId === 'PRICE_MODIFICATION_BLOCKED' ||
        v.ruleId === 'RESTRICTED_FIELD_EXTRACTED',
    );
    expect(priceViolations.length).toBeGreaterThanOrEqual(2);
    // All price violations should reference the price intent's fields
    for (const v of priceViolations) {
      expect(v.field).toBe('netPrice');
    }
  });
});
