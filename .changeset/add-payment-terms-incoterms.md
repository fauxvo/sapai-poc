---
"@sapai-poc/api": minor
"@sapai-poc/dashboard": minor
"@sapai-poc/shared": minor
---

Add payment terms and incoterms resolution, reference data endpoints, and dashboard rendering

- **Reference data endpoints**: New `/reference/payment-terms` and `/reference/incoterms` static routes serving SAP T052 payment terms and Incoterms 2010/2020 classifications. No SAP auth required.
- **Reference lookup resolution**: New `reference_lookup` strategy in EntityResolver with four-tier matching: exact key, net-days extraction (payment terms only), description substring, and Levenshtein fuzzy. Higher fuzzy threshold (0.75) for short reference codes — fuzzy matches return `ambiguous` confidence with candidates instead of auto-accepting.
- **Multiple substring match handling**: When description substring matching finds multiple results, returns `ambiguous` with candidate list instead of silently falling through to fuzzy tier.
- **Security guardrails**: `INVALID_PAYMENT_TERMS` and `INVALID_INCOTERMS` rules block unresolvable codes. Applied to both `update` and `create` operations.
- **PO header updates**: New SAP fields — `incotermsVersion`, `incotermsLocation2`, `cashDiscount1Days/Percent`, `cashDiscount2Days/Percent`, `netPaymentDays`. Full read-before-update support.
- **Shared entity mappings**: `ENTITY_TYPE_TO_FIELD` and `FIELD_LABELS` exported from `@sapai-poc/shared` — DRY mapping used by EntityResolver, PlanBuilder, and dashboard.
- **POHeaderSummary expanded**: Now includes `incotermsClassification` for current-value context in both payment terms and incoterms resolution.
- **Dashboard**: New `ReferenceResolutionCard` component for payment terms/incoterms in the resolving stage. `MatchBadge` styles for `exact_key`, `net_days`, `description_substring`. `ExecutionPlanCard` enhanced with intent ID badge (uppercase), from→to change details, and body field rendering. `PlanBuilder` descriptions now show from→to values (e.g., "Update paymentTerms NT60 → NT08 on PO 4500002143").
- **New read intents**: `LIST_PAYMENT_TERMS` and `LIST_INCOTERMS` for querying available reference data.
