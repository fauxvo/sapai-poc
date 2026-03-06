---
"@sapai-poc/api": minor
"@sapai-poc/dashboard": minor
"@sapai-poc/shared": minor
---

Add SAP security guardrails engine, message decomposer, corroborator, and delivery date support

- **SecurityGuardrailsEngine**: New "guarding" pipeline stage with 21 SAP security guardrails that evaluate before plan building. Blocks price modifications, negative quantities, deleted PO changes, past delivery dates, and more.
- **UNIT_COHERENCE_MISMATCH guardrail** (rule 20): Blocks when user specifies a dimensional unit (ft, mm, kg) but SAP item is tracked in count units (EA, PC). Reuses the Corroborator's existing `quantity_unit_coherence` signal.
- **CORROBORATION_FAILURE guardrail** (rule 21): Blocks when corroboration shows zero matches across 2+ signals, indicating the user's description of the item fundamentally doesn't match SAP data (wrong item/wrong PO scenario).
- **MessageDecomposer**: Pre-processes complex emails and multi-item messages before intent parsing, extracting structured change specifications.
- **Corroborator**: Cross-references resolved SAP entities against parsed intent fields via weighted signals (quantity, description, price, plant, unit, delivery date, qty/unit coherence).
- **Delivery date support**: End-to-end — intent registry, schedule line expansion, entity metadata, corroboration signal, plan builder routing, executor via schedule line service, dashboard display.
- **Price modification blocked**: Defense-in-depth at three layers (intent registry, AI prompt, SAP security guardrails engine).
- **Current date injection**: AI prompts now include today's date for correct year inference on date fields.
- **Dashboard improvements**: HR separators between pipeline stages, collapsible guard checks table, violation severity cards, delivery date in SAP item data.
- **Email paste handling**: Pasting an email into the "New Pipeline Run" textarea auto-extracts the Subject line into the run name field and strips email headers (Subject, From, To, etc.) from the body. All pastes trim trailing newlines.
