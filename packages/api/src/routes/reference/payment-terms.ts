import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import * as HttpStatusCodes from 'stoker/http-status-codes';
import jsonContent from 'stoker/openapi/helpers/json-content';

const PaymentTermSchema = z
  .object({
    key: z.string(),
    description: z.string(),
    cashDiscount1Days: z.number().nullable(),
    cashDiscount1Percent: z.number().nullable(),
    cashDiscount2Days: z.number().nullable(),
    cashDiscount2Percent: z.number().nullable(),
    netPaymentDays: z.number(),
  })
  .openapi('PaymentTerm');

/**
 * Static reference data for SAP payment terms.
 *
 * SAP has no released OData API to list payment terms (I_PaymentTerms CDS view
 * is not exposed). These are the known terms configured in table T052 for the
 * connected S/4HANA system.
 */
export const PAYMENT_TERMS = [
  {
    key: '0001',
    description: 'Payable immediately Due net',
    cashDiscount1Days: null,
    cashDiscount1Percent: null,
    cashDiscount2Days: null,
    cashDiscount2Percent: null,
    netPaymentDays: 0,
  },
  {
    key: '0002',
    description: '14 days 3%, 30 days 2%, 45 days net',
    cashDiscount1Days: 14,
    cashDiscount1Percent: 3,
    cashDiscount2Days: 30,
    cashDiscount2Percent: 2,
    netPaymentDays: 45,
  },
  {
    key: '0003',
    description: '10 days 2%, 30 days net',
    cashDiscount1Days: 10,
    cashDiscount1Percent: 2,
    cashDiscount2Days: null,
    cashDiscount2Percent: null,
    netPaymentDays: 30,
  },
  {
    key: '0004',
    description: 'Within 30 days 2% cash discount',
    cashDiscount1Days: 30,
    cashDiscount1Percent: 2,
    cashDiscount2Days: null,
    cashDiscount2Percent: null,
    netPaymentDays: 30,
  },
  {
    key: 'NT00',
    description: 'Payable immediately Due net',
    cashDiscount1Days: null,
    cashDiscount1Percent: null,
    cashDiscount2Days: null,
    cashDiscount2Percent: null,
    netPaymentDays: 0,
  },
  {
    key: 'NT08',
    description: 'Within 8 days Due net',
    cashDiscount1Days: null,
    cashDiscount1Percent: null,
    cashDiscount2Days: null,
    cashDiscount2Percent: null,
    netPaymentDays: 8,
  },
  {
    key: 'NT15',
    description: 'Within 15 days Due net',
    cashDiscount1Days: null,
    cashDiscount1Percent: null,
    cashDiscount2Days: null,
    cashDiscount2Percent: null,
    netPaymentDays: 15,
  },
  {
    key: 'NT30',
    description: 'Within 30 days Due net',
    cashDiscount1Days: null,
    cashDiscount1Percent: null,
    cashDiscount2Days: null,
    cashDiscount2Percent: null,
    netPaymentDays: 30,
  },
  {
    key: 'NT45',
    description: 'Within 45 days Due net',
    cashDiscount1Days: null,
    cashDiscount1Percent: null,
    cashDiscount2Days: null,
    cashDiscount2Percent: null,
    netPaymentDays: 45,
  },
  {
    key: 'NT60',
    description: 'Within 60 days Due net',
    cashDiscount1Days: null,
    cashDiscount1Percent: null,
    cashDiscount2Days: null,
    cashDiscount2Percent: null,
    netPaymentDays: 60,
  },
] as const;

const listRoute = createRoute({
  method: 'get',
  path: '/payment-terms',
  tags: ['Reference Data'],
  summary: 'List available payment terms',
  description:
    'Returns the known payment term codes and their conditions. ' +
    'SAP does not expose payment terms via OData — this is static reference data.',
  responses: {
    [HttpStatusCodes.OK]: jsonContent(
      z.object({
        success: z.literal(true),
        data: z.array(PaymentTermSchema),
      }),
      'List of payment terms',
    ),
  },
});

const app = new OpenAPIHono();

app.openapi(listRoute, (c) => {
  return c.json(
    { success: true as const, data: [...PAYMENT_TERMS] },
    HttpStatusCodes.OK,
  );
});

export { app as paymentTermsApp };
