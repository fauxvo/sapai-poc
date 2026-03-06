import { describe, it, expect, vi } from 'vitest';
import type { ExecutionPlan } from '@sapai-poc/shared';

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

import { Executor } from './Executor.js';
import type { ExecutorDeps } from './Executor.js';

function createMockPOService() {
  return {
    getById: vi.fn().mockResolvedValue({
      success: true,
      data: { purchaseOrder: '4500000001', supplier: '17300001' },
    }),
    getAll: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getItems: vi.fn().mockResolvedValue({ success: true, data: [] }),
    getItem: vi.fn().mockResolvedValue({
      success: true,
      data: { purchaseOrderItem: '00010' },
    }),
    updateItem: vi.fn().mockResolvedValue({
      success: true,
      data: { purchaseOrderItem: '00010', orderQuantity: 44 },
    }),
    updateHeader: vi.fn().mockResolvedValue({ success: true, data: {} }),
    create: vi.fn().mockResolvedValue({ success: true, data: {} }),
    addItem: vi.fn().mockResolvedValue({ success: true, data: {} }),
    delete: vi.fn().mockResolvedValue({ success: true, data: undefined }),
    deleteItem: vi.fn().mockResolvedValue({ success: true, data: undefined }),
    deleteItemsBatch: vi.fn().mockResolvedValue({
      success: true,
      data: {
        purchaseOrder: '4500000001',
        totalRequested: 2,
        totalSucceeded: 2,
        totalFailed: 0,
        results: [
          { purchaseOrderItem: '20', success: true },
          { purchaseOrderItem: '30', success: true },
        ],
      },
    }),
    updateItemsBatch: vi.fn().mockResolvedValue({
      success: true,
      data: {
        purchaseOrder: '4500000001',
        totalRequested: 2,
        totalSucceeded: 2,
        totalFailed: 0,
        results: [
          { purchaseOrderItem: '20', success: true },
          { purchaseOrderItem: '30', success: true },
        ],
      },
    }),
  } as unknown as NonNullable<ExecutorDeps['poService']>;
}

function createMockNoteService() {
  return {
    getNotes: vi.fn().mockResolvedValue({
      success: true,
      data: [
        {
          purchaseOrder: '4500000001',
          textObjectType: 'F01',
          language: 'EN',
          plainLongText: 'Deliver to dock 5',
        },
      ],
    }),
    updateNote: vi.fn().mockResolvedValue({
      success: true,
      data: {
        purchaseOrder: '4500000001',
        textObjectType: 'F01',
        language: 'EN',
        plainLongText: 'Updated text',
      },
    }),
    createNote: vi.fn().mockResolvedValue({
      success: true,
      data: {
        purchaseOrder: '4500000001',
        textObjectType: 'F01',
        language: 'EN',
        plainLongText: 'New note',
      },
    }),
    deleteNote: vi.fn().mockResolvedValue({ success: true, data: undefined }),
  } as unknown as NonNullable<ExecutorDeps['noteService']>;
}

function createMockAuditLogger() {
  return {
    log: vi.fn().mockResolvedValue({}),
  } as unknown as NonNullable<ExecutorDeps['auditLogger']>;
}

describe('Executor', () => {
  it('executes a read plan successfully', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_test1',
      createdAt: new Date().toISOString(),
      requiresApproval: false,
      summary: 'Get PO',
      intents: [
        {
          intentId: 'GET_PURCHASE_ORDER',
          description: 'Retrieve PO 4500000001',
          apiCall: { method: 'GET', path: '/sap/purchase-orders/4500000001' },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(result.results).toHaveLength(1);
    expect(result.results[0].success).toBe(true);
    expect(poService.getById).toHaveBeenCalledWith('4500000001');
    expect(auditLogger.log).toHaveBeenCalled();
  });

  it('executes an update plan', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_test2',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Update item',
      intents: [
        {
          intentId: 'UPDATE_PO_ITEM',
          description: 'Update quantity',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001/items/00010',
            body: { quantity: 44 },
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

  it('handles execution failure gracefully', async () => {
    const poService = createMockPOService();
    (poService.getById as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      error: {
        message: 'PO not found',
        httpStatus: 404,
        code: 'NOT_FOUND',
        details: [],
      },
    });
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_test3',
      createdAt: new Date().toISOString(),
      requiresApproval: false,
      summary: 'Get PO',
      intents: [
        {
          intentId: 'GET_PURCHASE_ORDER',
          description: 'Retrieve PO',
          apiCall: { method: 'GET', path: '/sap/purchase-orders/9999999999' },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(false);
    expect(result.results[0].success).toBe(false);
    expect(result.results[0].error).toBe('PO not found');
  });

  it('executes multi-intent plans', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_test4',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Get PO then update',
      intents: [
        {
          intentId: 'GET_PURCHASE_ORDER',
          description: 'Get PO',
          apiCall: { method: 'GET', path: '/sap/purchase-orders/4500000001' },
          resolvedEntities: [],
          risks: [],
        },
        {
          intentId: 'UPDATE_PO_ITEM',
          description: 'Update item',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001/items/00010',
            body: { quantity: 44 },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(result.results).toHaveLength(2);
    expect(auditLogger.log).toHaveBeenCalledTimes(2);
  });

  it('executes LIST_PAYMENT_TERMS returning static data', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_ref1',
      createdAt: new Date().toISOString(),
      requiresApproval: false,
      summary: 'List payment terms',
      intents: [
        {
          intentId: 'LIST_PAYMENT_TERMS',
          description: 'List available payment terms',
          apiCall: { method: 'GET', path: '/reference/payment-terms' },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(result.results[0].success).toBe(true);
    expect(Array.isArray(result.results[0].data)).toBe(true);
    const terms = result.results[0].data as { key: string }[];
    expect(terms.some((t) => t.key === 'NT30')).toBe(true);
  });

  it('executes LIST_INCOTERMS returning static data', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_ref2',
      createdAt: new Date().toISOString(),
      requiresApproval: false,
      summary: 'List incoterms',
      intents: [
        {
          intentId: 'LIST_INCOTERMS',
          description: 'List available incoterms',
          apiCall: { method: 'GET', path: '/reference/incoterms' },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(result.results[0].success).toBe(true);
    expect(Array.isArray(result.results[0].data)).toBe(true);
    const terms = result.results[0].data as { key: string }[];
    expect(terms.some((t) => t.key === 'FOB')).toBe(true);
  });

  it('handles delete operations', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_test5',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Delete PO',
      intents: [
        {
          intentId: 'DELETE_PURCHASE_ORDER',
          description: 'Delete PO 4500000001',
          apiCall: {
            method: 'DELETE',
            path: '/sap/purchase-orders/4500000001',
          },
          resolvedEntities: [],
          risks: ['This is a destructive operation'],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(poService.delete).toHaveBeenCalledWith('4500000001');
  });

  // ── PO Notes ─────────────────────────────────────────────────────

  it('executes GET_PO_NOTES', async () => {
    const noteService = createMockNoteService();
    const executor = new Executor({
      poService: createMockPOService(),
      auditLogger: createMockAuditLogger(),
      noteService,
    });

    const plan: ExecutionPlan = {
      planId: 'plan_notes1',
      createdAt: new Date().toISOString(),
      requiresApproval: false,
      summary: 'Get PO notes',
      intents: [
        {
          intentId: 'GET_PO_NOTES',
          description: 'Get notes for PO',
          apiCall: {
            method: 'GET',
            path: '/sap/purchase-orders/4500000001/notes',
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(result.results[0].success).toBe(true);
    expect(noteService.getNotes).toHaveBeenCalledWith('4500000001');
  });

  it('executes UPDATE_PO_NOTE with explicit F02 type', async () => {
    const noteService = createMockNoteService();
    const executor = new Executor({
      poService: createMockPOService(),
      auditLogger: createMockAuditLogger(),
      noteService,
    });

    const plan: ExecutionPlan = {
      planId: 'plan_notes2',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Update internal note',
      intents: [
        {
          intentId: 'UPDATE_PO_NOTE',
          description: 'Update internal note',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001/notes',
            body: {
              plainLongText: 'Internal memo',
              textType: 'F02',
              language: 'EN',
            },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(noteService.updateNote).toHaveBeenCalledWith(
      '4500000001',
      'F02',
      'EN',
      { plainLongText: 'Internal memo' },
    );
  });

  it('executes UPDATE_PO_NOTE defaults to F01/EN', async () => {
    const noteService = createMockNoteService();
    const executor = new Executor({
      poService: createMockPOService(),
      auditLogger: createMockAuditLogger(),
      noteService,
    });

    const plan: ExecutionPlan = {
      planId: 'plan_notes3',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Update header text',
      intents: [
        {
          intentId: 'UPDATE_PO_NOTE',
          description: 'Update header text',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001/notes',
            body: { plainLongText: 'Deliver to dock 5' },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(noteService.updateNote).toHaveBeenCalledWith(
      '4500000001',
      'F01',
      'EN',
      { plainLongText: 'Deliver to dock 5' },
    );
  });

  it('executes CREATE_PO_NOTE', async () => {
    const noteService = createMockNoteService();
    const executor = new Executor({
      poService: createMockPOService(),
      auditLogger: createMockAuditLogger(),
      noteService,
    });

    const plan: ExecutionPlan = {
      planId: 'plan_notes4',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Create PO note',
      intents: [
        {
          intentId: 'CREATE_PO_NOTE',
          description: 'Create header note',
          apiCall: {
            method: 'POST',
            path: '/sap/purchase-orders/4500000001/notes',
            body: { plainLongText: 'New note' },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(noteService.createNote).toHaveBeenCalledWith('4500000001', {
      textObjectType: 'F01',
      language: 'EN',
      plainLongText: 'New note',
    });
  });

  it('executes DELETE_PO_NOTE', async () => {
    const noteService = createMockNoteService();
    const executor = new Executor({
      poService: createMockPOService(),
      auditLogger: createMockAuditLogger(),
      noteService,
    });

    const plan: ExecutionPlan = {
      planId: 'plan_notes5',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Delete PO note',
      intents: [
        {
          intentId: 'DELETE_PO_NOTE',
          description: 'Delete header text',
          apiCall: {
            method: 'DELETE',
            path: '/sap/purchase-orders/4500000001/notes',
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(noteService.deleteNote).toHaveBeenCalledWith(
      '4500000001',
      'F01',
      'EN',
    );
  });

  it('handles GET_PO_NOTES failure', async () => {
    const noteService = createMockNoteService();
    (noteService.getNotes as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      error: {
        message: 'PO not found',
        httpStatus: 404,
        code: 'NOT_FOUND',
        details: [],
      },
    });
    const executor = new Executor({
      poService: createMockPOService(),
      auditLogger: createMockAuditLogger(),
      noteService,
    });

    const plan: ExecutionPlan = {
      planId: 'plan_notes_fail',
      createdAt: new Date().toISOString(),
      requiresApproval: false,
      summary: 'Get notes for missing PO',
      intents: [
        {
          intentId: 'GET_PO_NOTES',
          description: 'Get notes',
          apiCall: {
            method: 'GET',
            path: '/sap/purchase-orders/9999999999/notes',
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(false);
    expect(result.results[0].success).toBe(false);
    expect(result.results[0].error).toBe('PO not found');
  });

  it('rejects UPDATE_PO_NOTE with missing plainLongText', async () => {
    const noteService = createMockNoteService();
    const executor = new Executor({
      poService: createMockPOService(),
      auditLogger: createMockAuditLogger(),
      noteService,
    });

    const plan: ExecutionPlan = {
      planId: 'plan_notes_notext',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Update note without text',
      intents: [
        {
          intentId: 'UPDATE_PO_NOTE',
          description: 'Update note',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001/notes',
            body: { textType: 'F01' },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(false);
    expect(result.results[0].success).toBe(false);
    expect(result.results[0].error).toBe(
      'Missing note text (plainLongText)',
    );
    expect(noteService.updateNote).not.toHaveBeenCalled();
  });

  it('rejects CREATE_PO_NOTE with missing plainLongText', async () => {
    const noteService = createMockNoteService();
    const executor = new Executor({
      poService: createMockPOService(),
      auditLogger: createMockAuditLogger(),
      noteService,
    });

    const plan: ExecutionPlan = {
      planId: 'plan_notes_notext2',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Create note without text',
      intents: [
        {
          intentId: 'CREATE_PO_NOTE',
          description: 'Create note',
          apiCall: {
            method: 'POST',
            path: '/sap/purchase-orders/4500000001/notes',
            body: {},
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(false);
    expect(result.results[0].success).toBe(false);
    expect(result.results[0].error).toBe(
      'Missing note text (plainLongText)',
    );
    expect(noteService.createNote).not.toHaveBeenCalled();
  });

  it('rejects note operations with invalid textType', async () => {
    const noteService = createMockNoteService();
    const executor = new Executor({
      poService: createMockPOService(),
      auditLogger: createMockAuditLogger(),
      noteService,
    });

    const plan: ExecutionPlan = {
      planId: 'plan_notes_badtype',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Update note with bad type',
      intents: [
        {
          intentId: 'UPDATE_PO_NOTE',
          description: 'Update note',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001/notes',
            body: { plainLongText: 'test', textType: 'F99' },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(false);
    expect(result.results[0].success).toBe(false);
    expect(result.results[0].error).toContain('Invalid text type');
    expect(result.results[0].error).toContain('F99');
    expect(noteService.updateNote).not.toHaveBeenCalled();
  });

  // ── Batch Delete PO Items ─────────────────────────────────────────

  it('executes BATCH_DELETE_PO_ITEMS successfully', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_batch_del1',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Batch delete items',
      intents: [
        {
          intentId: 'BATCH_DELETE_PO_ITEMS',
          description: 'Delete Items 20, 30 from PO 4500000001',
          apiCall: {
            method: 'POST',
            path: '/sap/purchase-orders/4500000001/items/batch-delete',
            body: { items: ['20', '30'] },
          },
          resolvedEntities: [],
          risks: ['This is a destructive operation'],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(result.results[0].success).toBe(true);
    expect(poService.deleteItemsBatch).toHaveBeenCalledWith('4500000001', {
      items: ['20', '30'],
    });
  });

  it('executes BATCH_UPDATE_PO_ITEMS successfully', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_batch_upd1',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Batch update items',
      intents: [
        {
          intentId: 'BATCH_UPDATE_PO_ITEMS',
          description: 'Update items 20, 30 on PO 4500000001',
          apiCall: {
            method: 'POST',
            path: '/sap/purchase-orders/4500000001/items/batch-update',
            body: {
              items: [
                { itemNumber: '20', quantity: 75 },
                { itemNumber: '30', plant: '1710' },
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
    expect(result.results[0].success).toBe(true);
    expect(poService.updateItemsBatch).toHaveBeenCalledWith('4500000001', {
      items: [
        { itemNumber: '20', quantity: 75 },
        { itemNumber: '30', plant: '1710' },
      ],
    });
  });

  it('handles BATCH_UPDATE_PO_ITEMS partial failure', async () => {
    const poService = createMockPOService();
    (
      poService.updateItemsBatch as ReturnType<typeof vi.fn>
    ).mockResolvedValue({
      success: true,
      data: {
        purchaseOrder: '4500000001',
        totalRequested: 2,
        totalSucceeded: 1,
        totalFailed: 1,
        results: [
          { purchaseOrderItem: '20', success: true },
          {
            purchaseOrderItem: '30',
            success: false,
            error: {
              httpStatus: 400,
              code: 'MEPO/003',
              message: 'Value not allowed',
            },
          },
        ],
      },
    });
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_batch_upd2',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Batch update items',
      intents: [
        {
          intentId: 'BATCH_UPDATE_PO_ITEMS',
          description: 'Update items 20, 30 on PO 4500000001',
          apiCall: {
            method: 'POST',
            path: '/sap/purchase-orders/4500000001/items/batch-update',
            body: {
              items: [
                { itemNumber: '20', quantity: 75 },
                { itemNumber: '30', quantity: 0 },
              ],
            },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(false);
    expect(result.results[0].success).toBe(false);
    expect(result.results[0].partialSuccess).toBe(true);
    expect(result.results[0].error).toContain('1 of 2');
  });

  it('handles BATCH_DELETE_PO_ITEMS partial failure', async () => {
    const poService = createMockPOService();
    (
      poService.deleteItemsBatch as ReturnType<typeof vi.fn>
    ).mockResolvedValue({
      success: true,
      data: {
        purchaseOrder: '4500000001',
        totalRequested: 2,
        totalSucceeded: 1,
        totalFailed: 1,
        results: [
          { purchaseOrderItem: '20', success: true },
          {
            purchaseOrderItem: '30',
            success: false,
            error: {
              httpStatus: 400,
              code: 'MEPO/005',
              message: 'Quantity already received',
            },
          },
        ],
      },
    });
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_batch_del2',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Batch delete items',
      intents: [
        {
          intentId: 'BATCH_DELETE_PO_ITEMS',
          description: 'Delete Items 20, 30 from PO 4500000001',
          apiCall: {
            method: 'POST',
            path: '/sap/purchase-orders/4500000001/items/batch-delete',
            body: { items: ['20', '30'] },
          },
          resolvedEntities: [],
          risks: ['This is a destructive operation'],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(false);
    expect(result.results[0].success).toBe(false);
    expect(result.results[0].partialSuccess).toBe(true);
    expect(result.results[0].error).toContain('1 of 2');
  });

  // ── Field Whitelist Enforcement ──────────────────────────────────

  it('strips unauthorized fields from UPDATE_PO_ITEM body', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_wl1',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Update item with injected netPrice',
      intents: [
        {
          intentId: 'UPDATE_PO_ITEM',
          description: 'Update quantity',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001/items/00010',
            body: { quantity: 44, netPrice: 99.99 },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    // netPrice should have been stripped before calling the service
    expect(poService.updateItem).toHaveBeenCalledWith('4500000001', '00010', {
      quantity: 44,
    });
    // Should have logged a security audit event
    const auditCalls = (auditLogger.log as ReturnType<typeof vi.fn>).mock.calls;
    const securityLog = auditCalls.find(
      (c: unknown[]) =>
        (c[0] as Record<string, unknown>).input &&
        ((c[0] as Record<string, Record<string, unknown>>).input as Record<string, unknown>)
          .securityEvent === 'FIELD_WHITELIST_STRIPPED',
    );
    expect(securityLog).toBeDefined();
  });

  it('strips netPrice from batch update items array', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_wl2',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Batch update with injected netPrice',
      intents: [
        {
          intentId: 'BATCH_UPDATE_PO_ITEMS',
          description: 'Update items',
          apiCall: {
            method: 'POST',
            path: '/sap/purchase-orders/4500000001/items/batch-update',
            body: {
              items: [
                { itemNumber: '20', quantity: 75, netPrice: 50 },
                { itemNumber: '30', quantity: 20 },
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
        { itemNumber: '20', quantity: 75 },
        { itemNumber: '30', quantity: 20 },
      ],
    });
  });

  it('strips injected fields from BATCH_DELETE_PO_ITEMS body', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_wl_bd',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Batch delete with injected field',
      intents: [
        {
          intentId: 'BATCH_DELETE_PO_ITEMS',
          description: 'Delete items',
          apiCall: {
            method: 'POST',
            path: '/sap/purchase-orders/4500000001/items/batch-delete',
            body: { items: ['10', '20'], malicious: true },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(true);
    expect(poService.deleteItemsBatch).toHaveBeenCalledWith('4500000001', {
      items: ['10', '20'],
    });
    // Audit logger should record the stripped field
    const logMock = auditLogger.log as ReturnType<typeof vi.fn>;
    const securityLog = logMock.mock.calls.find(
      (c: unknown[]) =>
        (c[0] as Record<string, Record<string, unknown>>).input
          ?.securityEvent === 'FIELD_WHITELIST_STRIPPED',
    );
    expect(securityLog).toBeDefined();
  });

  it('does not mutate the original plan object when stripping fields', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const originalItems = [
      { itemNumber: '20', quantity: 75, netPrice: 50 },
      { itemNumber: '30', quantity: 20, badField: 'x' },
    ];
    const plan: ExecutionPlan = {
      planId: 'plan_nomutate',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Verify no mutation',
      intents: [
        {
          intentId: 'BATCH_UPDATE_PO_ITEMS',
          description: 'Update items',
          apiCall: {
            method: 'POST',
            path: '/sap/purchase-orders/4500000001/items/batch-update',
            body: { items: originalItems },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    await executor.execute(plan);

    // Original item objects must still have their injected fields
    expect(originalItems[0]).toHaveProperty('netPrice', 50);
    expect(originalItems[1]).toHaveProperty('badField', 'x');
    // Original body must still reference the same items array
    expect(plan.intents[0].apiCall.body!.items).toBe(originalItems);
  });

  it('strips unknown field names from UPDATE_PO_ITEM body', async () => {
    const poService = createMockPOService();
    const auditLogger = createMockAuditLogger();
    const executor = new Executor({ poService, auditLogger });

    const plan: ExecutionPlan = {
      planId: 'plan_wl3',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Update with unknown fields',
      intents: [
        {
          intentId: 'UPDATE_PO_ITEM',
          description: 'Update quantity',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001/items/00010',
            body: {
              quantity: 44,
              price: 10,
              unitPrice: 10,
              NetPriceAmount: 10,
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

  it('rejects invalid language code', async () => {
    const noteService = createMockNoteService();
    const executor = new Executor({
      poService: createMockPOService(),
      auditLogger: createMockAuditLogger(),
      noteService,
    });

    const plan: ExecutionPlan = {
      planId: 'plan_notes_badlang',
      createdAt: new Date().toISOString(),
      requiresApproval: true,
      summary: 'Update note with bad language',
      intents: [
        {
          intentId: 'UPDATE_PO_NOTE',
          description: 'Update note',
          apiCall: {
            method: 'PATCH',
            path: '/sap/purchase-orders/4500000001/notes',
            body: {
              plainLongText: 'test',
              language: 'English',
            },
          },
          resolvedEntities: [],
          risks: [],
        },
      ],
    };

    const result = await executor.execute(plan);

    expect(result.overallSuccess).toBe(false);
    expect(result.results[0].success).toBe(false);
    expect(result.results[0].error).toContain('Invalid language code');
    expect(result.results[0].error).toContain('English');
    expect(noteService.updateNote).not.toHaveBeenCalled();
  });
});
