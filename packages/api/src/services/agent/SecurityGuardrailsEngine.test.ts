import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the db module to prevent bun:sqlite import in Node/vitest
vi.mock('../../db/index.js', () => ({ db: null }));

import { SecurityGuardrailsEngine } from './SecurityGuardrailsEngine.js';
import type { ParsedIntent, ResolvedEntity } from '@sapai-poc/shared';

function makeIntent(
  intentId: string,
  fields: Record<string, unknown> = {},
): ParsedIntent {
  return {
    intentId,
    confidence: 0.95,
    extractedFields: fields,
  };
}

function makePOEntity(
  poNumber: string,
  overrides: Partial<{
    isDeleted: boolean;
    releaseNotCompleted: boolean;
    totalItems: number;
    currency: string;
    supplier: string;
    incotermsClassification: string;
    incotermsVersion: string;
  }> = {},
): ResolvedEntity {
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
        supplier: overrides.supplier ?? '17300001',
        companyCode: '1710',
        orderType: 'NB',
        purchasingOrg: '1710',
        purchasingGroup: '001',
        currency: overrides.currency ?? 'USD',
        paymentTerms: 'NET30',
        incotermsClassification:
          overrides.incotermsClassification ?? '',
        incotermsVersion: overrides.incotermsVersion ?? '',
        createdBy: 'TESTUSER',
        creationDate: '2025-01-01',
        isDeleted: overrides.isDeleted ?? false,
        releaseNotCompleted: overrides.releaseNotCompleted ?? false,
        totalItems: overrides.totalItems ?? 5,
        items: [],
      },
    },
  };
}

function makeItemEntity(
  itemNumber: string,
  overrides: Partial<{
    quantity: number;
    netPrice: number;
    isCompletelyDelivered: boolean;
    isFinallyInvoiced: boolean;
    purchasingDocumentDeletionCode: string;
  }> = {},
): ResolvedEntity {
  return {
    originalValue: `line ${itemNumber}`,
    resolvedValue: itemNumber.padStart(5, '0'),
    resolvedLabel: `Item ${itemNumber.padStart(5, '0')} — Test Material`,
    confidence: 'exact',
    matchType: 'numeric_pad',
    entityType: 'purchaseOrderItem',
    metadata: {
      itemNumber: itemNumber.padStart(5, '0'),
      description: 'Test Material',
      material: 'MAT-001',
      quantity: overrides.quantity ?? 100,
      unit: 'EA',
      netPrice: overrides.netPrice ?? 25.0,
      currency: 'USD',
      plant: '1710',
      isCompletelyDelivered: overrides.isCompletelyDelivered ?? false,
      isFinallyInvoiced: overrides.isFinallyInvoiced ?? false,
      purchasingDocumentDeletionCode:
        overrides.purchasingDocumentDeletionCode ?? '',
    },
  };
}

describe('SecurityGuardrailsEngine', () => {
  let engine: SecurityGuardrailsEngine;

  beforeEach(() => {
    engine = new SecurityGuardrailsEngine();
  });

  // -----------------------------------------------------------------------
  // Read operations — should pass all rules
  // -----------------------------------------------------------------------
  it('passes all rules for read-only intents', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('GET_PURCHASE_ORDER', { poNumber: '4500000001' }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(result.passed).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  // -----------------------------------------------------------------------
  // NEGATIVE_QUANTITY
  // -----------------------------------------------------------------------
  it('blocks negative quantity on UPDATE_PO_ITEM', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: -44,
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1'),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'NEGATIVE_QUANTITY',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.field).toBe('quantity');
  });

  it('blocks negative quantity on ADD_PO_ITEM', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('ADD_PO_ITEM', {
          poNumber: '4500000001',
          quantity: -10,
          netPrice: 5.0,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(result.passed).toBe(false);
    expect(
      result.violations.some((v) => v.ruleId === 'NEGATIVE_QUANTITY'),
    ).toBe(true);
  });

  // -----------------------------------------------------------------------
  // ZERO_QUANTITY
  // -----------------------------------------------------------------------
  it('warns on zero quantity', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 0,
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1'),
        ],
      },
    ]);

    expect(result.passed).toBe(true); // warn doesn't block
    const warn = result.violations.find(
      (v) => v.ruleId === 'ZERO_QUANTITY',
    );
    expect(warn).toBeDefined();
    expect(warn!.severity).toBe('warn');
  });

  // -----------------------------------------------------------------------
  // EXCESSIVE_QUANTITY
  // -----------------------------------------------------------------------
  it('warns on excessive quantity (> 999,999)', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 5_000_000,
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1'),
        ],
      },
    ]);

    expect(result.passed).toBe(true);
    const warn = result.violations.find(
      (v) => v.ruleId === 'EXCESSIVE_QUANTITY',
    );
    expect(warn).toBeDefined();
    expect(warn!.severity).toBe('warn');
  });

  // -----------------------------------------------------------------------
  // QUANTITY_SPIKE
  // -----------------------------------------------------------------------
  it('warns on 5x+ quantity increase', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 600, // 6x the current 100
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1', { quantity: 100 }),
        ],
      },
    ]);

    expect(result.passed).toBe(true);
    const warn = result.violations.find(
      (v) => v.ruleId === 'QUANTITY_SPIKE',
    );
    expect(warn).toBeDefined();
    expect(warn!.message).toContain('6x');
  });

  it('does not warn on reasonable quantity increase', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 200, // 2x, reasonable
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1', { quantity: 100 }),
        ],
      },
    ]);

    expect(
      result.violations.some((v) => v.ruleId === 'QUANTITY_SPIKE'),
    ).toBe(false);
  });

  // -----------------------------------------------------------------------
  // QUANTITY_CLIFF
  // -----------------------------------------------------------------------
  it('warns on >90% quantity drop', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 5, // 95% drop from 100
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1', { quantity: 100 }),
        ],
      },
    ]);

    const warn = result.violations.find(
      (v) => v.ruleId === 'QUANTITY_CLIFF',
    );
    expect(warn).toBeDefined();
    expect(warn!.severity).toBe('warn');
  });

  // -----------------------------------------------------------------------
  // PRICE_MODIFICATION_BLOCKED
  // -----------------------------------------------------------------------
  it('blocks price modification on existing items', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          netPrice: 99.99,
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1', { netPrice: 25.0 }),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'PRICE_MODIFICATION_BLOCKED',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.field).toBe('netPrice');
  });

  it('does NOT block price on new item creation', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('ADD_PO_ITEM', {
          poNumber: '4500000001',
          netPrice: 50.0,
          quantity: 10,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'PRICE_MODIFICATION_BLOCKED',
      ),
    ).toBe(false);
  });

  // -----------------------------------------------------------------------
  // NEGATIVE_PRICE
  // -----------------------------------------------------------------------
  it('blocks negative price on ADD_PO_ITEM', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('ADD_PO_ITEM', {
          poNumber: '4500000001',
          netPrice: -10.0,
          quantity: 5,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(result.passed).toBe(false);
    expect(
      result.violations.some((v) => v.ruleId === 'NEGATIVE_PRICE'),
    ).toBe(true);
  });

  it('blocks negative price in CREATE_PURCHASE_ORDER items array', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('CREATE_PURCHASE_ORDER', {
          companyCode: '1710',
          orderType: 'NB',
          supplier: '17300001',
          purchasingOrg: '1710',
          purchasingGroup: '001',
          currency: 'USD',
          items: [
            { material: 'MAT-001', quantity: 10, netPrice: 5.0 },
            { material: 'MAT-002', quantity: 5, netPrice: -3.0 },
          ],
        }),
        resolvedEntities: [],
      },
    ]);

    expect(result.passed).toBe(false);
    const priceViolation = result.violations.find(
      (v) => v.ruleId === 'NEGATIVE_PRICE',
    );
    expect(priceViolation).toBeDefined();
    expect(priceViolation!.field).toBe('items[1].netPrice');
  });

  // -----------------------------------------------------------------------
  // DELETED_PO_MODIFICATION
  // -----------------------------------------------------------------------
  it('blocks modification on deleted PO', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 50,
        }),
        resolvedEntities: [
          makePOEntity('4500000001', { isDeleted: true }),
          makeItemEntity('1'),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'DELETED_PO_MODIFICATION',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
  });

  it('blocks adding items to deleted PO', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('ADD_PO_ITEM', {
          poNumber: '4500000001',
          quantity: 10,
          netPrice: 5.0,
        }),
        resolvedEntities: [
          makePOEntity('4500000001', { isDeleted: true }),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    expect(
      result.violations.some(
        (v) => v.ruleId === 'DELETED_PO_MODIFICATION',
      ),
    ).toBe(true);
  });

  // -----------------------------------------------------------------------
  // RELEASED_PO_WARNING
  // -----------------------------------------------------------------------
  it('warns when modifying PO with incomplete release', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          paymentTerms: 'NET60',
        }),
        resolvedEntities: [
          makePOEntity('4500000001', { releaseNotCompleted: true }),
        ],
      },
    ]);

    expect(result.passed).toBe(true); // warn doesn't block
    const warn = result.violations.find(
      (v) => v.ruleId === 'RELEASED_PO_WARNING',
    );
    expect(warn).toBeDefined();
    expect(warn!.message).toContain('incomplete release');
  });

  // -----------------------------------------------------------------------
  // LAST_ITEM_DELETE
  // -----------------------------------------------------------------------
  it('warns when deleting last item on PO', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('DELETE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
        }),
        resolvedEntities: [
          makePOEntity('4500000001', { totalItems: 1 }),
          makeItemEntity('1'),
        ],
      },
    ]);

    const warn = result.violations.find(
      (v) => v.ruleId === 'LAST_ITEM_DELETE',
    );
    expect(warn).toBeDefined();
    expect(warn!.severity).toBe('warn');
  });

  // -----------------------------------------------------------------------
  // SUPPLIER_CHANGE
  // -----------------------------------------------------------------------
  it('warns on supplier change', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          supplier: '17300099',
        }),
        resolvedEntities: [
          makePOEntity('4500000001', { supplier: '17300001' }),
        ],
      },
    ]);

    const warn = result.violations.find(
      (v) => v.ruleId === 'SUPPLIER_CHANGE',
    );
    expect(warn).toBeDefined();
    expect(warn!.message).toContain('17300001');
    expect(warn!.message).toContain('17300099');
  });

  // -----------------------------------------------------------------------
  // CURRENCY_CHANGE_BLOCKED
  // -----------------------------------------------------------------------
  it('blocks currency change on existing PO', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          documentCurrency: 'EUR',
        }),
        resolvedEntities: [
          makePOEntity('4500000001', { currency: 'USD' }),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'CURRENCY_CHANGE_BLOCKED',
    );
    expect(block).toBeDefined();
    expect(block!.message).toContain('USD');
    expect(block!.message).toContain('EUR');
  });

  it('allows same currency (no-op)', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          documentCurrency: 'USD',
        }),
        resolvedEntities: [
          makePOEntity('4500000001', { currency: 'USD' }),
        ],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'CURRENCY_CHANGE_BLOCKED',
      ),
    ).toBe(false);
  });

  // -----------------------------------------------------------------------
  // DELETE_PO_SAFETY
  // -----------------------------------------------------------------------
  it('provides safety info for PO deletion', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('DELETE_PURCHASE_ORDER', {
          poNumber: '4500000001',
        }),
        resolvedEntities: [
          makePOEntity('4500000001', { totalItems: 3 }),
        ],
      },
    ]);

    const info = result.violations.find(
      (v) => v.ruleId === 'DELETE_PO_SAFETY',
    );
    expect(info).toBeDefined();
    expect(info!.severity).toBe('info');
    expect(info!.message).toContain('3 line item(s)');
  });

  // -----------------------------------------------------------------------
  // DELIVERED_ITEM_MODIFICATION
  // -----------------------------------------------------------------------
  it('blocks quantity change on fully delivered item', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 50,
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1', { isCompletelyDelivered: true }),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'DELIVERED_ITEM_MODIFICATION',
    );
    expect(block).toBeDefined();
  });

  it('allows non-quantity changes on delivered item', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          description: 'New description',
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1', { isCompletelyDelivered: true }),
        ],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'DELIVERED_ITEM_MODIFICATION',
      ),
    ).toBe(false);
  });

  // -----------------------------------------------------------------------
  // INVOICED_ITEM_MODIFICATION
  // -----------------------------------------------------------------------
  it('blocks modification on finally invoiced item', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 50,
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1', { isFinallyInvoiced: true }),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVOICED_ITEM_MODIFICATION',
    );
    expect(block).toBeDefined();
  });

  it('blocks deletion of finally invoiced item', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('DELETE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1', { isFinallyInvoiced: true }),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVOICED_ITEM_MODIFICATION',
      ),
    ).toBe(true);
  });

  // -----------------------------------------------------------------------
  // DELETED_ITEM_MODIFICATION
  // -----------------------------------------------------------------------
  it('blocks modification on deleted item', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 50,
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1', {
            purchasingDocumentDeletionCode: 'L',
          }),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'DELETED_ITEM_MODIFICATION',
    );
    expect(block).toBeDefined();
  });

  // -----------------------------------------------------------------------
  // ITEMS_NEGATIVE_QUANTITY (CREATE_PURCHASE_ORDER items array)
  // -----------------------------------------------------------------------
  it('blocks negative quantity in CREATE_PO items array', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('CREATE_PURCHASE_ORDER', {
          companyCode: '1710',
          orderType: 'NB',
          supplier: '17300001',
          purchasingOrg: '1710',
          purchasingGroup: '001',
          currency: 'USD',
          items: [
            { material: 'MAT-001', quantity: 10, netPrice: 5.0 },
            { material: 'MAT-002', quantity: -5, netPrice: 3.0 },
          ],
        }),
        resolvedEntities: [],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'ITEMS_NEGATIVE_QUANTITY',
    );
    expect(block).toBeDefined();
    expect(block!.field).toBe('items[1].quantity');
  });

  // -----------------------------------------------------------------------
  // LOW_CONFIDENCE_ENTITY
  // -----------------------------------------------------------------------
  it('warns on low confidence entity for write operation', () => {
    const lowConfEntity: ResolvedEntity = {
      originalValue: 'the brakes',
      resolvedValue: '00030',
      resolvedLabel: 'Item 00030 — Brake pads',
      confidence: 'low',
      matchType: 'fuzzy',
      entityType: 'purchaseOrderItem',
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'the brakes',
          quantity: 50,
        }),
        resolvedEntities: [makePOEntity('4500000001'), lowConfEntity],
      },
    ]);

    const warn = result.violations.find(
      (v) => v.ruleId === 'LOW_CONFIDENCE_ENTITY',
    );
    expect(warn).toBeDefined();
    expect(warn!.severity).toBe('warn');
  });

  // -----------------------------------------------------------------------
  // UNIT_COHERENCE_MISMATCH
  // -----------------------------------------------------------------------
  it('blocks when quantity_unit_coherence signal is mismatch', () => {
    const itemWithMismatch: ResolvedEntity = {
      originalValue: 'line 1',
      resolvedValue: '00010',
      resolvedLabel: 'Item 00010 — 35ft Copper Pipe',
      confidence: 'exact',
      matchType: 'numeric_pad',
      entityType: 'purchaseOrderItem',
      metadata: {
        itemNumber: '00010',
        description: '35ft Copper Pipe',
        material: 'PIPE-CU-35',
        quantity: 35,
        unit: 'EA',
        netPrice: 125.0,
        currency: 'USD',
      },
      corroboration: {
        initialConfidence: 0.85,
        finalConfidence: 0.4,
        signals: [
          {
            id: 'quantity_unit_coherence',
            label: 'Unit Coherence',
            userClaim: '75ft',
            sapValue: 'EA',
            result: 'mismatch',
            weight: 0.3,
            explanation:
              'User specified "75ft" but SAP item is tracked in EA (each). This looks like a material specification, not a quantity.',
          },
        ],
        matchCount: 0,
        signalCount: 1,
      },
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 75,
        }),
        resolvedEntities: [makePOEntity('4500000001'), itemWithMismatch],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'UNIT_COHERENCE_MISMATCH',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.field).toBe('quantity');
    expect(block!.currentValue).toBe('75ft');
    expect(block!.sapValue).toBe('EA');
    expect(block!.suggestedFix).toContain('material specification change');
  });

  it('passes when quantity_unit_coherence signal is match', () => {
    const itemWithMatch: ResolvedEntity = {
      originalValue: 'line 1',
      resolvedValue: '00010',
      resolvedLabel: 'Item 00010 — Brake Pads',
      confidence: 'exact',
      matchType: 'numeric_pad',
      entityType: 'purchaseOrderItem',
      metadata: {
        itemNumber: '00010',
        quantity: 35,
        unit: 'EA',
      },
      corroboration: {
        initialConfidence: 0.85,
        finalConfidence: 0.9,
        signals: [
          {
            id: 'quantity_unit_coherence',
            label: 'Unit Coherence',
            userClaim: '75',
            sapValue: 'EA',
            result: 'match',
            weight: 0.3,
            explanation: 'No dimensional unit specified — compatible with EA.',
          },
        ],
        matchCount: 1,
        signalCount: 1,
      },
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 75,
        }),
        resolvedEntities: [makePOEntity('4500000001'), itemWithMatch],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'UNIT_COHERENCE_MISMATCH',
      ),
    ).toBe(false);
  });

  it('passes when no corroboration data exists', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 75,
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1', { quantity: 35 }),
        ],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'UNIT_COHERENCE_MISMATCH',
      ),
    ).toBe(false);
  });

  // -----------------------------------------------------------------------
  // CORROBORATION_FAILURE
  // -----------------------------------------------------------------------
  it('blocks when corroboration has 0 matches across 2+ signals (wrong entity)', () => {
    const wrongItem: ResolvedEntity = {
      originalValue: 'PO 4500000004/10',
      resolvedValue: '00010',
      resolvedLabel: 'Item 00010 — Shock Kit-550',
      confidence: 'exact',
      matchType: 'numeric_pad',
      entityType: 'purchaseOrderItem',
      metadata: {
        itemNumber: '00010',
        description: 'Shock Kit-550',
        material: 'MZ-RM-M550-10',
        quantity: 35,
        unit: 'PC',
        netPrice: 95.58,
        currency: 'USD',
      },
      corroboration: {
        initialConfidence: 0.95,
        finalConfidence: 0.67,
        signals: [
          {
            id: 'quantity_match',
            label: 'Quantity',
            userClaim: '251',
            sapValue: '35 PC',
            result: 'mismatch',
            weight: 0.25,
            explanation:
              'User claims original quantity 251 but SAP shows 35 PC.',
          },
          {
            id: 'description_match',
            label: 'Description',
            userClaim: 'industrial sealant',
            sapValue: 'Shock Kit-550 MZ-RM-M550-10',
            result: 'mismatch',
            weight: 0.2,
            explanation:
              'User described "industrial sealant" but item is Shock Kit-550.',
          },
        ],
        matchCount: 0,
        signalCount: 2,
      },
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000004',
          itemIdentifier: 'PO 4500000004/10',
          quantity: 45,
        }),
        resolvedEntities: [makePOEntity('4500000004'), wrongItem],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'CORROBORATION_FAILURE',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.message).toContain('None of the corroboration signals matched');
    expect(block!.message).toContain('Quantity');
    expect(block!.message).toContain('Description');
    expect(block!.suggestedFix).toContain('different item or PO');
  });

  it('passes when corroboration has at least 1 match', () => {
    const partialMatch: ResolvedEntity = {
      originalValue: 'line 1',
      resolvedValue: '00010',
      resolvedLabel: 'Item 00010 — Brake Pads',
      confidence: 'exact',
      matchType: 'numeric_pad',
      entityType: 'purchaseOrderItem',
      metadata: { itemNumber: '00010', quantity: 100, unit: 'EA' },
      corroboration: {
        initialConfidence: 0.85,
        finalConfidence: 0.8,
        signals: [
          {
            id: 'quantity_match',
            label: 'Quantity',
            userClaim: '100',
            sapValue: '100 EA',
            result: 'match',
            weight: 0.25,
            explanation: 'Quantity matches.',
          },
          {
            id: 'description_match',
            label: 'Description',
            userClaim: 'brake pads',
            sapValue: 'Brake Pads',
            result: 'match',
            weight: 0.2,
            explanation: 'Description matches.',
          },
        ],
        matchCount: 2,
        signalCount: 2,
      },
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 150,
        }),
        resolvedEntities: [makePOEntity('4500000001'), partialMatch],
      },
    ]);

    expect(
      result.violations.some((v) => v.ruleId === 'CORROBORATION_FAILURE'),
    ).toBe(false);
  });

  it('does not block when corroboration signals are partial (not mismatch)', () => {
    const partialSignals: ResolvedEntity = {
      originalValue: 'line 1',
      resolvedValue: '00010',
      resolvedLabel: 'Item 00010 — Brake Assembly',
      confidence: 'exact',
      matchType: 'numeric_pad',
      entityType: 'purchaseOrderItem',
      metadata: { itemNumber: '00010', quantity: 100, unit: 'EA' },
      corroboration: {
        initialConfidence: 0.85,
        finalConfidence: 0.75,
        signals: [
          {
            id: 'quantity_match',
            label: 'Quantity',
            userClaim: '100 pieces',
            sapValue: '100 EA',
            result: 'partial',
            weight: 0.25,
            explanation: 'Numeric values match but unit phrasing differs.',
          },
          {
            id: 'description_match',
            label: 'Description',
            userClaim: 'brakes',
            sapValue: 'Brake Assembly Kit',
            result: 'partial',
            weight: 0.2,
            explanation: 'Partial keyword overlap.',
          },
        ],
        matchCount: 0,
        signalCount: 2,
      },
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 150,
        }),
        resolvedEntities: [makePOEntity('4500000001'), partialSignals],
      },
    ]);

    // partial signals indicate *some* correlation — should NOT block
    expect(
      result.violations.some((v) => v.ruleId === 'CORROBORATION_FAILURE'),
    ).toBe(false);
  });

  it('passes corroboration check with only 1 signal evaluated', () => {
    const singleSignal: ResolvedEntity = {
      originalValue: 'line 1',
      resolvedValue: '00010',
      resolvedLabel: 'Item 00010 — Test',
      confidence: 'exact',
      matchType: 'numeric_pad',
      entityType: 'purchaseOrderItem',
      metadata: { itemNumber: '00010', quantity: 100, unit: 'EA' },
      corroboration: {
        initialConfidence: 0.85,
        finalConfidence: 0.75,
        signals: [
          {
            id: 'quantity_match',
            label: 'Quantity',
            userClaim: '200',
            sapValue: '100 EA',
            result: 'mismatch',
            weight: 0.25,
            explanation: 'Quantity mismatch.',
          },
        ],
        matchCount: 0,
        signalCount: 1,
      },
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 200,
        }),
        resolvedEntities: [makePOEntity('4500000001'), singleSignal],
      },
    ]);

    // Only 1 signal evaluated — not enough evidence to block
    expect(
      result.violations.some((v) => v.ruleId === 'CORROBORATION_FAILURE'),
    ).toBe(false);
  });

  it('does not trigger corroboration failure on read operations', () => {
    const wrongItem: ResolvedEntity = {
      originalValue: 'line 1',
      resolvedValue: '00010',
      resolvedLabel: 'Item 00010 — Shock Kit-550',
      confidence: 'exact',
      matchType: 'numeric_pad',
      entityType: 'purchaseOrderItem',
      corroboration: {
        initialConfidence: 0.95,
        finalConfidence: 0.67,
        signals: [
          {
            id: 'quantity_match',
            label: 'Quantity',
            userClaim: '251',
            sapValue: '35 PC',
            result: 'mismatch',
            weight: 0.25,
            explanation: 'Mismatch.',
          },
          {
            id: 'description_match',
            label: 'Description',
            userClaim: 'sealant',
            sapValue: 'Shock Kit-550',
            result: 'mismatch',
            weight: 0.2,
            explanation: 'Mismatch.',
          },
        ],
        matchCount: 0,
        signalCount: 2,
      },
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('GET_PURCHASE_ORDER', {
          poNumber: '4500000004',
        }),
        resolvedEntities: [makePOEntity('4500000004'), wrongItem],
      },
    ]);

    // Read intents don't trigger update/delete guardrails
    expect(
      result.violations.some((v) => v.ruleId === 'CORROBORATION_FAILURE'),
    ).toBe(false);
  });

  // -----------------------------------------------------------------------
  // INVALID_PAYMENT_TERMS
  // -----------------------------------------------------------------------
  it('blocks when payment terms resolved with low confidence', () => {
    const lowConfPaymentTerm: ResolvedEntity = {
      originalValue: 'NET99',
      resolvedValue: 'NET99',
      resolvedLabel: 'Unknown paymentTerm: "NET99"',
      confidence: 'low',
      matchType: 'none',
      entityType: 'paymentTerm',
      metadata: {
        availableValues: [
          '0001',
          '0002',
          '0003',
          '0004',
          'NT00',
          'NT08',
          'NT15',
          'NT30',
          'NT45',
          'NT60',
        ],
      },
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          paymentTerms: 'NET99',
        }),
        resolvedEntities: [makePOEntity('4500000001'), lowConfPaymentTerm],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_PAYMENT_TERMS',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.field).toBe('paymentTerms');
    expect(block!.message).toContain('NET99');
    expect(block!.suggestedFix).toContain('NT30');
  });

  it('blocks when payment terms resolved with ambiguous confidence', () => {
    const ambiguousPaymentTerm: ResolvedEntity = {
      originalValue: 'net 30 days',
      resolvedValue: 'NT30',
      resolvedLabel: 'NT30 — Within 30 days Due net',
      confidence: 'ambiguous',
      matchType: 'net_days',
      entityType: 'paymentTerm',
      metadata: {},
      candidates: [
        {
          originalValue: 'net 30 days',
          resolvedValue: 'NT30',
          resolvedLabel: 'NT30 — Within 30 days Due net',
          confidence: 'high',
          matchType: 'net_days',
          entityType: 'paymentTerm',
        },
        {
          originalValue: 'net 30 days',
          resolvedValue: '0003',
          resolvedLabel: '0003 — 10 days 2%, 30 days net',
          confidence: 'high',
          matchType: 'net_days',
          entityType: 'paymentTerm',
        },
      ],
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          paymentTerms: 'net 30 days',
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          ambiguousPaymentTerm,
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_PAYMENT_TERMS',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.field).toBe('paymentTerms');
    expect(block!.message).toContain('Candidates: NT30, 0003');
    // LOW_CONFIDENCE_ENTITY should NOT fire for reference entities
    expect(
      result.violations.some(
        (v) => v.ruleId === 'LOW_CONFIDENCE_ENTITY',
      ),
    ).toBe(false);
  });

  it('does not fire LOW_CONFIDENCE_ENTITY for low-confidence reference entities', () => {
    const lowConfPaymentTerm: ResolvedEntity = {
      originalValue: 'XYZZY',
      resolvedValue: 'XYZZY',
      resolvedLabel: 'Unknown paymentTerm: "XYZZY"',
      confidence: 'low',
      matchType: 'none',
      entityType: 'paymentTerm',
      metadata: { availableValues: ['NT30'] },
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          paymentTerms: 'XYZZY',
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          lowConfPaymentTerm,
        ],
      },
    ]);

    // INVALID_PAYMENT_TERMS should fire
    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_PAYMENT_TERMS',
      ),
    ).toBe(true);
    // LOW_CONFIDENCE_ENTITY should NOT fire for reference entity types
    expect(
      result.violations.some(
        (v) => v.ruleId === 'LOW_CONFIDENCE_ENTITY',
      ),
    ).toBe(false);
  });

  it('passes when payment terms resolved with exact confidence', () => {
    const validPaymentTerm: ResolvedEntity = {
      originalValue: 'NT30',
      resolvedValue: 'NT30',
      resolvedLabel: 'NT30 — Within 30 days Due net',
      confidence: 'exact',
      matchType: 'exact_key',
      entityType: 'paymentTerm',
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          paymentTerms: 'NT30',
        }),
        resolvedEntities: [makePOEntity('4500000001'), validPaymentTerm],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_PAYMENT_TERMS',
      ),
    ).toBe(false);
  });

  it('passes when payment terms resolved with high confidence', () => {
    const highConfPaymentTerm: ResolvedEntity = {
      originalValue: 'Net 8',
      resolvedValue: 'NT08',
      resolvedLabel: 'NT08 — Within 8 days Due net',
      confidence: 'high',
      matchType: 'net_days',
      entityType: 'paymentTerm',
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          paymentTerms: 'NT08',
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          highConfPaymentTerm,
        ],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_PAYMENT_TERMS',
      ),
    ).toBe(false);
  });

  // -----------------------------------------------------------------------
  // INVALID_INCOTERMS
  // -----------------------------------------------------------------------
  it('blocks when incoterms resolved with low confidence', () => {
    const lowConfIncoterm: ResolvedEntity = {
      originalValue: 'XYZ',
      resolvedValue: 'XYZ',
      resolvedLabel: 'Unknown incoterm: "XYZ"',
      confidence: 'low',
      matchType: 'none',
      entityType: 'incoterm',
      metadata: {
        availableValues: [
          'CFR',
          'CIF',
          'CIP',
          'CPT',
          'DAP',
          'DPU',
          'DDP',
          'EXW',
          'FAS',
          'FCA',
          'FOB',
        ],
      },
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsClassification: 'XYZ',
        }),
        resolvedEntities: [makePOEntity('4500000001'), lowConfIncoterm],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_INCOTERMS',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.field).toBe('incotermsClassification');
    expect(block!.message).toContain('XYZ');
    expect(block!.suggestedFix).toContain('FOB');
  });

  it('blocks when incoterms resolved with ambiguous confidence', () => {
    const ambiguousIncoterm: ResolvedEntity = {
      originalValue: 'delivered',
      resolvedValue: 'DAP',
      resolvedLabel: 'DAP — Delivered at Place',
      confidence: 'ambiguous',
      matchType: 'fuzzy',
      entityType: 'incoterm',
      metadata: {},
      candidates: [
        {
          originalValue: 'delivered',
          resolvedValue: 'DAP',
          resolvedLabel: 'DAP — Delivered at Place',
          confidence: 'high',
          matchType: 'fuzzy',
          entityType: 'incoterm',
        },
        {
          originalValue: 'delivered',
          resolvedValue: 'DPU',
          resolvedLabel: 'DPU — Delivered at Place Unloaded',
          confidence: 'high',
          matchType: 'fuzzy',
          entityType: 'incoterm',
        },
        {
          originalValue: 'delivered',
          resolvedValue: 'DDP',
          resolvedLabel: 'DDP — Delivered Duty Paid',
          confidence: 'high',
          matchType: 'fuzzy',
          entityType: 'incoterm',
        },
      ],
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsClassification: 'delivered',
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          ambiguousIncoterm,
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_INCOTERMS',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.field).toBe('incotermsClassification');
    expect(block!.message).toContain('Candidates: DAP, DPU, DDP');
  });

  it('passes when incoterms resolved with exact confidence', () => {
    const validIncoterm: ResolvedEntity = {
      originalValue: 'FOB',
      resolvedValue: 'FOB',
      resolvedLabel: 'FOB — Free on Board',
      confidence: 'exact',
      matchType: 'exact_key',
      entityType: 'incoterm',
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsClassification: 'FOB',
        }),
        resolvedEntities: [makePOEntity('4500000001'), validIncoterm],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_INCOTERMS',
      ),
    ).toBe(false);
  });

  it('does not trigger INVALID_PAYMENT_TERMS when field is absent', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          supplier: '17300099',
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_PAYMENT_TERMS',
      ),
    ).toBe(false);
  });

  // -----------------------------------------------------------------------
  // INVALID_INCOTERMS_VERSION
  // -----------------------------------------------------------------------
  it('blocks when incotermsVersion is not a recognized version', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsVersion: '2025',
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_INCOTERMS_VERSION',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.field).toBe('incotermsVersion');
    expect(block!.message).toContain('2025');
    expect(block!.suggestedFix).toContain('2020');
  });

  it('blocks when incotermsVersion is an empty string', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsVersion: '',
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_INCOTERMS_VERSION',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
  });

  it('passes when incotermsVersion is valid', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsVersion: '2020',
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_INCOTERMS_VERSION',
      ),
    ).toBe(false);
  });

  it('blocks when incotermsVersion mismatches classification code', () => {
    const validIncoterm: ResolvedEntity = {
      originalValue: 'DAF',
      resolvedValue: 'DAF',
      resolvedLabel: 'DAF — Delivered at Frontier',
      confidence: 'exact',
      matchType: 'exact_key',
      entityType: 'incoterm',
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsClassification: 'DAF',
          incotermsVersion: '2020',
        }),
        resolvedEntities: [makePOEntity('4500000001'), validIncoterm],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_INCOTERMS_VERSION',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.message).toContain('DAF');
    expect(block!.message).toContain('2010');
    expect(block!.message).toContain('2020');
  });

  it('passes when incotermsVersion matches classification code', () => {
    const validIncoterm: ResolvedEntity = {
      originalValue: 'FOB',
      resolvedValue: 'FOB',
      resolvedLabel: 'FOB — Free on Board',
      confidence: 'exact',
      matchType: 'exact_key',
      entityType: 'incoterm',
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsClassification: 'FOB',
          incotermsVersion: '2020',
        }),
        resolvedEntities: [makePOEntity('4500000001'), validIncoterm],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_INCOTERMS_VERSION',
      ),
    ).toBe(false);
  });

  it('passes for multi-version code with either valid version (FOB + 2010)', () => {
    const validIncoterm: ResolvedEntity = {
      originalValue: 'FOB',
      resolvedValue: 'FOB',
      resolvedLabel: 'FOB — Free on Board',
      confidence: 'exact',
      matchType: 'exact_key',
      entityType: 'incoterm',
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsClassification: 'FOB',
          incotermsVersion: '2010',
        }),
        resolvedEntities: [makePOEntity('4500000001'), validIncoterm],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_INCOTERMS_VERSION',
      ),
    ).toBe(false);
  });

  it('blocks version-only update when PO header has incompatible code', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsVersion: '2020',
        }),
        resolvedEntities: [
          makePOEntity('4500000001', {
            incotermsClassification: 'DAF',
          }),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_INCOTERMS_VERSION',
    );
    expect(block).toBeDefined();
    expect(block!.message).toContain('DAF');
    expect(block!.message).toContain('2010');
  });

  it('blocks code-only update when PO header has incompatible version', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsClassification: 'DAF',
        }),
        resolvedEntities: [
          makePOEntity('4500000001', {
            incotermsVersion: '2020',
            incotermsClassification: 'FOB',
          }),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_INCOTERMS_VERSION',
    );
    expect(block).toBeDefined();
    expect(block!.field).toBe('incotermsClassification');
    expect(block!.message).toContain('DAF');
    expect(block!.message).toContain('2020');
  });

  it('passes code-only update when PO version is compatible', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsClassification: 'FOB',
        }),
        resolvedEntities: [
          makePOEntity('4500000001', {
            incotermsVersion: '2010',
            incotermsClassification: 'CIF',
          }),
        ],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_INCOTERMS_VERSION',
      ),
    ).toBe(false);
  });

  it('passes when classification is cleared (null) alongside version update', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsVersion: '2020',
          incotermsClassification: null,
        }),
        resolvedEntities: [
          makePOEntity('4500000001', {
            incotermsVersion: '2010',
            incotermsClassification: 'DAF',
          }),
        ],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_INCOTERMS_VERSION',
      ),
    ).toBe(false);
  });

  it('blocks version-exclusive code with wrong version (DPU + 2010)', () => {
    const validIncoterm: ResolvedEntity = {
      originalValue: 'DPU',
      resolvedValue: 'DPU',
      resolvedLabel: 'DPU — Delivered at Place Unloaded',
      confidence: 'exact',
      matchType: 'exact_key',
      entityType: 'incoterm',
    };

    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsClassification: 'DPU',
          incotermsVersion: '2010',
        }),
        resolvedEntities: [makePOEntity('4500000001'), validIncoterm],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_INCOTERMS_VERSION',
    );
    expect(block).toBeDefined();
    expect(block!.message).toContain('DPU');
    expect(block!.message).toContain('2020');
  });

  // -----------------------------------------------------------------------
  // INVALID_INCOTERMS_LOCATION1
  // -----------------------------------------------------------------------
  it('blocks when incotermsLocation1 exceeds SAP maximum length', () => {
    const longLocation = 'A'.repeat(71);
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsLocation1: longLocation,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_INCOTERMS_LOCATION1',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.field).toBe('incotermsLocation1');
    expect(block!.message).toContain('71 characters');
  });

  it('passes when incotermsLocation1 is within limit', () => {
    const validLocation = 'A'.repeat(70);
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsLocation1: validLocation,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_INCOTERMS_LOCATION1',
      ),
    ).toBe(false);
  });

  // -----------------------------------------------------------------------
  // INVALID_INCOTERMS_LOCATION2
  // -----------------------------------------------------------------------
  it('blocks when incotermsLocation2 exceeds SAP maximum length', () => {
    const longLocation = 'A'.repeat(71);
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsLocation2: longLocation,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(result.passed).toBe(false);
    const block = result.violations.find(
      (v) => v.ruleId === 'INVALID_INCOTERMS_LOCATION2',
    );
    expect(block).toBeDefined();
    expect(block!.severity).toBe('block');
    expect(block!.field).toBe('incotermsLocation2');
    expect(block!.message).toContain('71 characters');
  });

  it('passes when incotermsLocation2 is within limit', () => {
    const validLocation = 'A'.repeat(70);
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_HEADER', {
          poNumber: '4500000001',
          incotermsLocation2: validLocation,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(
      result.violations.some(
        (v) => v.ruleId === 'INVALID_INCOTERMS_LOCATION2',
      ),
    ).toBe(false);
  });

  // -----------------------------------------------------------------------
  // Multiple violations in one evaluation
  // -----------------------------------------------------------------------
  it('collects multiple violations from one intent', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: -44,
          netPrice: 99.99,
        }),
        resolvedEntities: [
          makePOEntity('4500000001', { isDeleted: true }),
          makeItemEntity('1'),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    // Should have: NEGATIVE_QUANTITY, PRICE_MODIFICATION_BLOCKED, DELETED_PO_MODIFICATION
    const ruleIds = result.violations.map((v) => v.ruleId);
    expect(ruleIds).toContain('NEGATIVE_QUANTITY');
    expect(ruleIds).toContain('PRICE_MODIFICATION_BLOCKED');
    expect(ruleIds).toContain('DELETED_PO_MODIFICATION');
  });

  // -----------------------------------------------------------------------
  // Clean update passes all rules
  // -----------------------------------------------------------------------
  it('passes for a clean quantity update', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: 150,
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1', { quantity: 100 }),
        ],
      },
    ]);

    // Should only have non-blocking violations (if any)
    expect(result.passed).toBe(true);
    const blocks = result.violations.filter((v) => v.severity === 'block');
    expect(blocks).toHaveLength(0);
  });

  // -----------------------------------------------------------------------
  // Multi-intent evaluation
  // -----------------------------------------------------------------------
  it('evaluates multiple intents independently', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('GET_PURCHASE_ORDER', {
          poNumber: '4500000001',
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: 'line 1',
          quantity: -10,
        }),
        resolvedEntities: [
          makePOEntity('4500000001'),
          makeItemEntity('1'),
        ],
      },
    ]);

    expect(result.passed).toBe(false);
    // Only the UPDATE should have violations, not the GET
    expect(
      result.violations.every(
        (v) => v.intentId === 'UPDATE_PO_ITEM',
      ),
    ).toBe(true);
  });

  // -----------------------------------------------------------------------
  // checksPerformed and rulesPassed counters
  // -----------------------------------------------------------------------
  it('tracks checksPerformed and rulesPassed', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('GET_PURCHASE_ORDER', {
          poNumber: '4500000001',
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    // Read intents skip most rules (which are for create/update/delete).
    // Only RESTRICTED_FIELD_EXTRACTED applies to 'all' categories,
    // so 1 check is performed and it passes (no restricted fields on GET_PURCHASE_ORDER).
    expect(result.checksPerformed).toBe(1);
    expect(result.rulesPassed).toBe(1);
    expect(result.violations).toHaveLength(0);
  });

  // ── RESTRICTED_FIELD_EXTRACTED ───────────────────────────────────

  it('blocks when restricted field netPrice is extracted on UPDATE_PO_ITEM', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: '10',
          netPrice: 99.99,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(result.passed).toBe(false);
    // Should trigger BOTH PRICE_MODIFICATION_BLOCKED and RESTRICTED_FIELD_EXTRACTED
    const ruleIds = result.violations.map((v) => v.ruleId);
    expect(ruleIds).toContain('PRICE_MODIFICATION_BLOCKED');
    expect(ruleIds).toContain('RESTRICTED_FIELD_EXTRACTED');
  });

  it('RESTRICTED_FIELD_EXTRACTED fires for each intent independently', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: '10',
          netPrice: 50,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: '20',
          netPrice: 75,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    expect(result.passed).toBe(false);
    const restrictedViolations = result.violations.filter(
      (v) => v.ruleId === 'RESTRICTED_FIELD_EXTRACTED',
    );
    expect(restrictedViolations.length).toBe(2);
  });

  it('does not trigger RESTRICTED_FIELD_EXTRACTED for non-restricted fields', () => {
    const result = engine.evaluate([
      {
        intent: makeIntent('UPDATE_PO_ITEM', {
          poNumber: '4500000001',
          itemIdentifier: '10',
          quantity: 44,
        }),
        resolvedEntities: [makePOEntity('4500000001')],
      },
    ]);

    const restrictedViolations = result.violations.filter(
      (v) => v.ruleId === 'RESTRICTED_FIELD_EXTRACTED',
    );
    expect(restrictedViolations).toHaveLength(0);
  });
});
