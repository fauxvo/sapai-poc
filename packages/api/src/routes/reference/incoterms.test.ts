import { describe, it, expect } from 'vitest';
import { incotermsApp } from './incoterms.js';
import { INCOTERMS } from './incoterms.js';

describe('GET /incoterms', () => {
  it('returns all incoterms with success envelope', async () => {
    const res = await incotermsApp.request('/incoterms');
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.data).toHaveLength(INCOTERMS.length);
  });

  it('includes FOB with correct description', async () => {
    const res = await incotermsApp.request('/incoterms');
    const body = await res.json();

    const fob = body.data.find(
      (t: { key: string }) => t.key === 'FOB',
    );
    expect(fob).toBeDefined();
    expect(fob.description).toBe('Free on Board');
    expect(fob.version).toBe('2020');
  });

  it('includes legacy 2010 terms', async () => {
    const res = await incotermsApp.request('/incoterms');
    const body = await res.json();

    const legacy = body.data.filter(
      (t: { version: string }) => t.version === '2010',
    );
    expect(legacy.length).toBeGreaterThan(0);
  });
});
