---
"@sapai-poc/api": patch
---

Add guardrail validation for incotermsVersion, incotermsLocation1, and incotermsLocation2

- **INVALID_INCOTERMS_VERSION**: Blocks unrecognized Incoterms versions with friendly message listing valid options (derived dynamically from INCOTERMS dataset).
- **INVALID_INCOTERMS_LOCATION1**: Blocks incotermsLocation1 values exceeding SAP's 70-character maximum.
- **INVALID_INCOTERMS_LOCATION2**: Blocks incotermsLocation2 values exceeding SAP's 70-character maximum.
- Pre-computed module-level constants for valid versions and max length to avoid per-evaluation allocation.
