# ADR-0071: No madzhab policy and no principle layer in v1

## Decision

KajianQ v1 neither filters nor compares answers by madzhab, and has no principle layer. The router may classify a question's madzhab and keep that classification on the Trace; the classification is not a retrieval filter and never becomes a stored preference, a Syafi'i-weighted default, or a side-by-side comparison. No stage routes for principles, and no answer claims a principle as its ground.

## Why

The corpus records no school per stored row and holds no principle, so both features can only subtract or invent. A filter whose dimension no row carries silently drops the constraint it was asked to honour, and the Trace then records a check the run did not perform. A principle document is a lens — a reading frame — not evidence: an answer that cited one would break the answer-from-context rule, and an answer that kept the rule could not use it. A comparison the corpus cannot support is answered from the model's memory, which is the failure the product exists to avoid.

## Consequences

- Both return only when corpus data exists: a school recorded per row at ingestion, and a curated anchor layer with owner-verified addresses. Each is a new decision, because a curated doctrine asset is a product asset rather than a schema change.
- The filter vocabulary admits no dimension the corpus cannot satisfy; a dimension absent from stored rows fails the run rather than being dropped.
- Trace-only classification is not a promise: a reader sees no school unless a retrieved source states one, and no answer explains a principle it did not retrieve.
