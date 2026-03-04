# Reference Data — Payment Terms & Incoterms

## Overview

The API serves static reference data for SAP payment terms and Incoterms
classifications. These are lookup tables used by the agent pipeline to resolve
natural-language input (e.g., "Net 30") into valid SAP codes (e.g., `NT30`).

## Why static?

SAP does not expose payment terms (table `T052`) or Incoterms via a released
OData API. The `I_PaymentTerms` CDS view exists in S/4HANA but is not surfaced
through standard API endpoints. Rather than calling an unreleased API or
maintaining a background sync job, we ship the known codes as static arrays.

## Where the data lives

| Data             | Source file                                        | SAP table |
|------------------|----------------------------------------------------|-----------|
| Payment terms    | `packages/api/src/routes/reference/payment-terms.ts` | T052      |
| Incoterms        | `packages/api/src/routes/reference/incoterms.ts`     | T052      |

These files export `PAYMENT_TERMS` and `INCOTERMS` arrays used by:

- **Reference endpoints** (`GET /reference/payment-terms`, `GET /reference/incoterms`) — public, no auth required
- **EntityResolver** — four-tier matching (exact key, net-days, description substring, fuzzy)
- **SecurityGuardrailsEngine** — blocks unresolvable codes, generates dynamic `suggestedFix` lists

## System-specific configuration

**The payment terms list reflects the T052 configuration of the connected
S/4HANA system.** Different SAP instances may have different payment term codes.

When deploying to a new SAP system:

1. Query the target system's T052 table to get the active payment terms
2. Update `PAYMENT_TERMS` in `payment-terms.ts` to match
3. The Incoterms list is standardized (ICC 2010/2020) and rarely needs changes

If valid payment term codes are missing from the static list, the agent pipeline
will block them with `INVALID_PAYMENT_TERMS` — users will see a "could not be
confidently resolved" error even though the code is valid in SAP.

## Endpoints

Both endpoints are intentionally **public** (no authentication required). They
serve static lookup data with no sensitive information. This allows the dashboard
to populate dropdowns without requiring a SAP session.

```
GET /reference/payment-terms  → { success: true, data: PaymentTerm[] }
GET /reference/incoterms      → { success: true, data: Incoterm[] }
```
