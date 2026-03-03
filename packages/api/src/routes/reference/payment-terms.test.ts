import { describe, it, expect } from 'vitest';
import { paymentTermsApp } from './payment-terms.js';
import { PAYMENT_TERMS } from './payment-terms.js';

describe('GET /payment-terms', () => {
  it('returns all payment terms with success envelope', async () => {
    const res = await paymentTermsApp.request('/payment-terms');
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(PAYMENT_TERMS.length);
  });

  it('includes NT30 with correct net payment days', async () => {
    const res = await paymentTermsApp.request('/payment-terms');
    const body = await res.json();

    const nt30 = body.data.find(
      (t: { key: string }) => t.key === 'NT30',
    );
    expect(nt30).toBeDefined();
    expect(nt30.description).toContain('30 days');
    expect(nt30.netPaymentDays).toBe(30);
    expect(nt30.cashDiscount1Days).toBeNull();
  });

  it('includes terms with cash discount conditions', async () => {
    const res = await paymentTermsApp.request('/payment-terms');
    const body = await res.json();

    const term0002 = body.data.find(
      (t: { key: string }) => t.key === '0002',
    );
    expect(term0002).toBeDefined();
    expect(term0002.cashDiscount1Days).toBe(14);
    expect(term0002.cashDiscount1Percent).toBe(3);
    expect(term0002.cashDiscount2Days).toBe(30);
    expect(term0002.cashDiscount2Percent).toBe(2);
    expect(term0002.netPaymentDays).toBe(45);
  });
});
