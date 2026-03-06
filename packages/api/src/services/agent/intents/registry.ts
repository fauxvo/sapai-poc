import type { IntentDefinition } from '@sapai-poc/shared';

export const intentRegistry: IntentDefinition[] = [
  {
    id: 'GET_PURCHASE_ORDER',
    name: 'View Purchase Order',
    description: 'Retrieve a purchase order by its number, including all items',
    category: 'read',
    confirmation: 'never',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description:
          'Purchase Order number (10-digit string, e.g., 4500000001)',
      },
    ],
    optionalFields: [],
    apiEndpoint: {
      method: 'GET',
      path: '/sap/purchase-orders/{poNumber}',
      pathParams: ['poNumber'],
    },
    examples: [
      'Show me PO 4500000001',
      'Get purchase order 4500000001',
      'Look up PO 4500000001',
      'What does PO 4500000001 look like?',
    ],
  },
  {
    id: 'LIST_PURCHASE_ORDERS',
    name: 'List Purchase Orders',
    description: 'List purchase orders with optional filters',
    category: 'read',
    confirmation: 'never',
    requiredFields: [],
    optionalFields: [
      {
        name: 'supplier',
        type: 'string',
        description: 'Filter by supplier number',
      },
      {
        name: 'companyCode',
        type: 'string',
        description: 'Filter by company code',
      },
      {
        name: 'purchasingOrganization',
        type: 'string',
        description: 'Filter by purchasing organization',
      },
      {
        name: 'purchasingGroup',
        type: 'string',
        description: 'Filter by purchasing group',
      },
      {
        name: 'orderType',
        type: 'string',
        description: 'Filter by order type (e.g., NB for standard)',
      },
      {
        name: 'top',
        type: 'number',
        description: 'Maximum number of results to return',
      },
    ],
    apiEndpoint: {
      method: 'GET',
      path: '/sap/purchase-orders',
      pathParams: [],
    },
    examples: [
      'List all purchase orders',
      'Show me POs for supplier 17300001',
      'Get the last 5 purchase orders',
      'Show purchase orders for company code 1710',
    ],
  },
  {
    id: 'CREATE_PURCHASE_ORDER',
    name: 'Create Purchase Order',
    description: 'Create a new purchase order with line items',
    category: 'create',
    confirmation: 'always',
    requiredFields: [
      {
        name: 'companyCode',
        type: 'string',
        description: 'Company code (e.g., 1710)',
      },
      {
        name: 'orderType',
        type: 'string',
        description: 'Order type (e.g., NB for standard)',
      },
      {
        name: 'supplier',
        type: 'string',
        description: 'Supplier number',
      },
      {
        name: 'purchasingOrg',
        type: 'string',
        description: 'Purchasing organization',
      },
      {
        name: 'purchasingGroup',
        type: 'string',
        description: 'Purchasing group',
      },
      {
        name: 'currency',
        type: 'string',
        description: 'Document currency (e.g., USD)',
      },
      {
        name: 'items',
        type: 'array',
        description:
          'Line items array with material, quantity, unit, plant, netPrice, deliveryDate',
      },
    ],
    optionalFields: [],
    apiEndpoint: {
      method: 'POST',
      path: '/sap/purchase-orders',
      pathParams: [],
      bodySchema: 'CreatePurchaseOrderInputSchema',
    },
    examples: [
      'Create a PO for 100 forks from supplier 17300001',
      'Make a new purchase order for company 1710',
    ],
  },
  {
    id: 'UPDATE_PO_HEADER',
    name: 'Update PO Header',
    description: 'Update header-level fields on a purchase order',
    category: 'update',
    confirmation: 'write_only',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description: 'Purchase Order number (10-digit string)',
      },
    ],
    optionalFields: [
      {
        name: 'supplier',
        type: 'string',
        description: 'New supplier number',
      },
      {
        name: 'paymentTerms',
        type: 'string',
        description:
          'Payment terms key. Valid codes: 0001 (immediate), 0002 (14d 3%/30d 2%/45d net), 0003 (10d 2%/30d net), 0004 (30d 2%), NT00 (immediate), NT08 (8d net), NT15 (15d net), NT30 (30d net), NT45 (45d net), NT60 (60d net)',
        resolutionStrategy: 'reference_lookup',
      },
      {
        name: 'purchasingGroup',
        type: 'string',
        description: 'Purchasing group',
      },
      {
        name: 'documentCurrency',
        type: 'string',
        description: 'Document currency',
      },
      {
        name: 'incotermsClassification',
        type: 'string',
        description:
          'Incoterms classification. Valid 2020 codes: CFR, CIF, CIP, CPT, DAP, DPU, DDP, EXW, FAS, FCA, FOB. Legacy 2010: DAF, DES, DEQ, DDU, DAT',
        resolutionStrategy: 'reference_lookup',
      },
      {
        name: 'incotermsLocation1',
        type: 'string',
        description: 'Incoterms location 1',
      },
      {
        name: 'incotermsVersion',
        type: 'string',
        description: 'Incoterms version (e.g., 2020)',
      },
      {
        name: 'incotermsLocation2',
        type: 'string',
        description: 'Incoterms location 2',
      },
    ],
    apiEndpoint: {
      method: 'PATCH',
      path: '/sap/purchase-orders/{poNumber}',
      pathParams: ['poNumber'],
      bodySchema: 'UpdatePOHeaderInputSchema',
    },
    examples: [
      'Change the payment terms on PO 4500000001 to NET30',
      'Update the supplier on PO 4500000001',
    ],
  },
  {
    id: 'UPDATE_PO_ITEM',
    name: 'Update Line Item',
    description: 'Update fields on a specific line item of a purchase order',
    category: 'update',
    confirmation: 'write_only',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description: 'Purchase Order number (10-digit string)',
      },
      {
        name: 'itemIdentifier',
        type: 'string',
        description:
          'Item number (e.g., 00010) or natural language description (e.g., "forks")',
        resolutionStrategy: 'fuzzy_lookup',
      },
    ],
    optionalFields: [
      {
        name: 'quantity',
        type: 'number',
        description: 'New order quantity',
      },
      {
        name: 'netPrice',
        type: 'number',
        description: 'Net price per unit',
        restricted: 'Prices are negotiated contract terms',
      },
      { name: 'plant', type: 'string', description: 'Plant code' },
      {
        name: 'description',
        type: 'string',
        description: 'Item text/description',
      },
      {
        name: 'deliveryDate',
        type: 'date',
        description: 'New requested delivery date (YYYY-MM-DD)',
      },
    ],
    apiEndpoint: {
      method: 'PATCH',
      path: '/sap/purchase-orders/{poNumber}/items/{itemId}',
      pathParams: ['poNumber', 'itemId'],
      bodySchema: 'UpdatePOItemInputSchema',
    },
    examples: [
      'Change the quantity of forks on PO 4500000001 to 44',
      'On PO 4500000001, set the plant for line 00020 to 1710',
      'Move the delivery date on line 10 of PO 4500000001 to April 30th',
      'Regarding PO 4500000001: Line 1 (Copper Piping): Increase from 35 to 75. Line 3 (Filters): Decrease from 35 to 20.',
    ],
  },
  {
    id: 'ADD_PO_ITEM',
    name: 'Add Line Item',
    description: 'Add a new line item to an existing purchase order',
    category: 'create',
    confirmation: 'always',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description: 'Purchase Order number (10-digit string)',
      },
      {
        name: 'itemNumber',
        type: 'string',
        description: 'Item number for the new line (e.g., 00030)',
      },
      { name: 'material', type: 'string', description: 'Material number' },
      {
        name: 'quantity',
        type: 'number',
        description: 'Order quantity',
      },
      {
        name: 'unit',
        type: 'string',
        description: 'Unit of measure (e.g., EA, PC)',
      },
      { name: 'plant', type: 'string', description: 'Plant code' },
      {
        name: 'netPrice',
        type: 'number',
        description: 'Net price per unit',
      },
      {
        name: 'deliveryDate',
        type: 'date',
        description: 'Requested delivery date (YYYY-MM-DD)',
      },
    ],
    optionalFields: [
      {
        name: 'description',
        type: 'string',
        description: 'Item text/description',
      },
    ],
    apiEndpoint: {
      method: 'POST',
      path: '/sap/purchase-orders/{poNumber}/items',
      pathParams: ['poNumber'],
      bodySchema: 'AddPOItemInputSchema',
    },
    examples: [
      'Add 50 spoons to PO 4500000001',
      'Add a new item to purchase order 4500000001',
    ],
  },
  {
    id: 'DELETE_PURCHASE_ORDER',
    name: 'Delete Purchase Order',
    description: 'Soft-delete an entire purchase order',
    category: 'delete',
    confirmation: 'always',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description: 'Purchase Order number (10-digit string)',
      },
    ],
    optionalFields: [],
    apiEndpoint: {
      method: 'DELETE',
      path: '/sap/purchase-orders/{poNumber}',
      pathParams: ['poNumber'],
    },
    examples: [
      'Delete PO 4500000001',
      'Remove purchase order 4500000001',
      'Cancel PO 4500000001',
    ],
  },
  {
    id: 'DELETE_PO_ITEM',
    name: 'Delete Line Item',
    description: 'Delete a specific line item from a purchase order',
    category: 'delete',
    confirmation: 'always',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description: 'Purchase Order number (10-digit string)',
      },
      {
        name: 'itemIdentifier',
        type: 'string',
        description:
          'Item number (e.g., 00010) or natural language description',
        resolutionStrategy: 'fuzzy_lookup',
      },
    ],
    optionalFields: [],
    apiEndpoint: {
      method: 'DELETE',
      path: '/sap/purchase-orders/{poNumber}/items/{itemId}',
      pathParams: ['poNumber', 'itemId'],
    },
    examples: [
      'Delete the forks item from PO 4500000001',
      'Remove item 00010 from PO 4500000001',
    ],
  },
  {
    id: 'GET_PO_ITEMS',
    name: 'View All Line Items',
    description: 'List all line items for a specific purchase order',
    category: 'read',
    confirmation: 'never',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description: 'Purchase Order number (10-digit string)',
      },
    ],
    optionalFields: [],
    apiEndpoint: {
      method: 'GET',
      path: '/sap/purchase-orders/{poNumber}/items',
      pathParams: ['poNumber'],
    },
    examples: [
      'Show items on PO 4500000001',
      'What items are on purchase order 4500000001?',
      'List the line items for PO 4500000001',
    ],
  },
  {
    id: 'GET_PO_ITEM',
    name: 'View Line Item',
    description: 'Get a specific line item on a purchase order',
    category: 'read',
    confirmation: 'never',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description: 'Purchase Order number (10-digit string)',
      },
      {
        name: 'itemIdentifier',
        type: 'string',
        description:
          'Item number (e.g., 00010) or natural language description',
        resolutionStrategy: 'fuzzy_lookup',
      },
    ],
    optionalFields: [],
    apiEndpoint: {
      method: 'GET',
      path: '/sap/purchase-orders/{poNumber}/items/{itemId}',
      pathParams: ['poNumber', 'itemId'],
    },
    examples: [
      'Show me the forks item on PO 4500000001',
      'Get item 00010 from PO 4500000001',
    ],
  },
  {
    id: 'LIST_PAYMENT_TERMS',
    name: 'List Payment Terms',
    description:
      'List available payment term codes with their conditions (cash discount days/percentages, net payment days)',
    category: 'read',
    confirmation: 'never',
    requiredFields: [],
    optionalFields: [],
    apiEndpoint: {
      method: 'GET',
      path: '/reference/payment-terms',
      pathParams: [],
    },
    examples: [
      'What payment terms are available?',
      'Show me the payment term codes',
      'List payment terms',
      'What does NT30 mean?',
    ],
  },
  {
    id: 'LIST_INCOTERMS',
    name: 'List Incoterms',
    description:
      'List available Incoterms classifications (trade terms for international commerce)',
    category: 'read',
    confirmation: 'never',
    requiredFields: [],
    optionalFields: [],
    apiEndpoint: {
      method: 'GET',
      path: '/reference/incoterms',
      pathParams: [],
    },
    examples: [
      'What Incoterms are available?',
      'Show me the incoterms options',
      'List incoterms',
      'What does FOB mean?',
    ],
  },
  {
    id: 'GET_PO_NOTES',
    name: 'View PO Notes',
    description:
      'Retrieve all header notes for a purchase order (all text types and languages)',
    category: 'read',
    confirmation: 'never',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description:
          'Purchase Order number (10-digit string, e.g., 4500000001)',
      },
    ],
    optionalFields: [],
    apiEndpoint: {
      method: 'GET',
      path: '/sap/purchase-orders/{poNumber}/notes',
      pathParams: ['poNumber'],
    },
    examples: [
      'Show me the notes on PO 4500000001',
      'What notes are on purchase order 4500000001?',
      'Get header text for PO 4500000001',
    ],
  },
  {
    id: 'UPDATE_PO_NOTE',
    name: 'Update PO Note',
    description:
      'Update the text of an existing header note on a purchase order. Text types: F01 = Header Text (printed on PO sent to supplier), F02 = Header Note (internal buyer memo). Defaults to F01/EN if not specified.',
    category: 'update',
    confirmation: 'write_only',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description:
          'Purchase Order number (10-digit string, e.g., 4500000001)',
      },
      {
        name: 'plainLongText',
        type: 'string',
        description: 'The new note text',
      },
    ],
    optionalFields: [
      {
        name: 'textType', // maps to SAP field textObjectType
        type: 'string',
        description:
          'Text object type: F01 (supplier-facing header text) or F02 (internal note). Defaults to F01.',
      },
      {
        name: 'language',
        type: 'string',
        description:
          'ISO 639-1 language code (2 chars, e.g., EN). Defaults to EN.',
      },
    ],
    apiEndpoint: {
      method: 'PATCH',
      path: '/sap/purchase-orders/{poNumber}/notes',
      pathParams: ['poNumber'],
    },
    examples: [
      'Update the header text on PO 4500000001 to say "Deliver to dock 5"',
      'Change the internal note on PO 4500000001',
      'Set the supplier text on PO 4500000001 to "Rush order"',
    ],
  },
  {
    id: 'CREATE_PO_NOTE',
    name: 'Create PO Note',
    description:
      'Create a new header note on a purchase order. Text types: F01 = Header Text (supplier-facing), F02 = Header Note (internal). Defaults to F01/EN.',
    category: 'create',
    confirmation: 'always',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description:
          'Purchase Order number (10-digit string, e.g., 4500000001)',
      },
      {
        name: 'plainLongText',
        type: 'string',
        description: 'The note text',
      },
    ],
    optionalFields: [
      {
        name: 'textType', // maps to SAP field textObjectType
        type: 'string',
        description:
          'Text object type: F01 (supplier-facing header text) or F02 (internal note). Defaults to F01.',
      },
      {
        name: 'language',
        type: 'string',
        description:
          'ISO 639-1 language code (2 chars, e.g., EN). Defaults to EN.',
      },
    ],
    apiEndpoint: {
      method: 'POST',
      path: '/sap/purchase-orders/{poNumber}/notes',
      pathParams: ['poNumber'],
    },
    examples: [
      'Add a note to PO 4500000001 saying "Deliver to dock 5"',
      'Create an internal note on PO 4500000001',
      'Add header text to purchase order 4500000001',
    ],
  },
  {
    id: 'DELETE_PO_NOTE',
    name: 'Delete PO Note',
    description:
      'Delete a header note from a purchase order. Defaults to F01/EN if text type and language are not specified. No plainLongText needed — the note is identified by text type and language.',
    category: 'delete',
    confirmation: 'always',
    requiredFields: [
      {
        name: 'poNumber',
        type: 'string',
        description:
          'Purchase Order number (10-digit string, e.g., 4500000001)',
      },
    ],
    optionalFields: [
      {
        name: 'textType', // maps to SAP field textObjectType
        type: 'string',
        description:
          'Text object type: F01 (supplier-facing header text) or F02 (internal note). Defaults to F01.',
      },
      {
        name: 'language',
        type: 'string',
        description:
          'ISO 639-1 language code (2 chars, e.g., EN). Defaults to EN.',
      },
    ],
    apiEndpoint: {
      method: 'DELETE',
      path: '/sap/purchase-orders/{poNumber}/notes',
      pathParams: ['poNumber'],
    },
    examples: [
      'Delete the header text on PO 4500000001',
      'Remove the internal note from PO 4500000001',
    ],
  },
];

export const intentMap = new Map(intentRegistry.map((i) => [i.id, i]));
