import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import jsonContent from 'stoker/openapi/helpers/json-content';

const IncotermSchema = z
  .object({
    key: z.string(),
    description: z.string(),
    version: z.string(),
  })
  .openapi('Incoterm');

/**
 * Static reference data for Incoterms classifications.
 * Covers both Incoterms 2010 and 2020 versions commonly used in SAP.
 */
export const INCOTERMS = [
  // Incoterms 2020
  { key: 'CFR', description: 'Cost and Freight', version: '2020' },
  { key: 'CIF', description: 'Cost, Insurance and Freight', version: '2020' },
  { key: 'CIP', description: 'Carriage and Insurance Paid To', version: '2020' },
  { key: 'CPT', description: 'Carriage Paid To', version: '2020' },
  { key: 'DAP', description: 'Delivered at Place', version: '2020' },
  { key: 'DPU', description: 'Delivered at Place Unloaded', version: '2020' },
  { key: 'DDP', description: 'Delivered Duty Paid', version: '2020' },
  { key: 'EXW', description: 'Ex Works', version: '2020' },
  { key: 'FAS', description: 'Free Alongside Ship', version: '2020' },
  { key: 'FCA', description: 'Free Carrier', version: '2020' },
  { key: 'FOB', description: 'Free on Board', version: '2020' },
  // Incoterms 2010 — codes shared with 2020
  { key: 'CFR', description: 'Cost and Freight', version: '2010' },
  { key: 'CIF', description: 'Cost, Insurance and Freight', version: '2010' },
  { key: 'CIP', description: 'Carriage and Insurance Paid To', version: '2010' },
  { key: 'CPT', description: 'Carriage Paid To', version: '2010' },
  { key: 'DDP', description: 'Delivered Duty Paid', version: '2010' },
  { key: 'EXW', description: 'Ex Works', version: '2010' },
  { key: 'FAS', description: 'Free Alongside Ship', version: '2010' },
  { key: 'FCA', description: 'Free Carrier', version: '2010' },
  { key: 'FOB', description: 'Free on Board', version: '2010' },
  // Incoterms 2010 — exclusive codes (not in 2020)
  { key: 'DAF', description: 'Delivered at Frontier', version: '2010' },
  { key: 'DES', description: 'Delivered Ex Ship', version: '2010' },
  { key: 'DEQ', description: 'Delivered Ex Quay', version: '2010' },
  { key: 'DDU', description: 'Delivered Duty Unpaid', version: '2010' },
  { key: 'DAT', description: 'Delivered at Terminal', version: '2010' },
] as const;

const listRoute = createRoute({
  method: 'get',
  path: '/incoterms',
  tags: ['Reference Data'],
  summary: 'List available Incoterms classifications',
  description:
    'Returns known Incoterms classifications. Each code appears once ' +
    'with its latest version. 2010-exclusive codes show version 2010.',
  responses: {
    [HttpStatusCodes.OK]: jsonContent(
      z.object({
        success: z.literal(true),
        data: z.array(IncotermSchema),
      }),
      'List of Incoterms',
    ),
  },
});

const app = new OpenAPIHono();

export const UNIQUE_INCOTERMS = [
  ...new Map(
    [...INCOTERMS]
      .sort((a, b) => a.version.localeCompare(b.version))
      .map((t) => [t.key, t] as const),
  ).values(),
].sort((a, b) => a.key.localeCompare(b.key));

app.openapi(listRoute, (c) => {
  return c.json(
    { success: true as const, data: UNIQUE_INCOTERMS },
    HttpStatusCodes.OK,
  );
});

export { app as incotermsApp };
