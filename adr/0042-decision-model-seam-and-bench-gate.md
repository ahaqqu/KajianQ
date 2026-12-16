# ADR-0042: The decision-model seam serves the reviewer pre-gate and the retrieval rerank behind a bench gate

## Decision

A model that answers typed structured questions over a state — not generation,
not embeddings — rides its own `Decider` seam beside `Provider`, config-driven
and vendor-name-free, its failures on the provider error type so retry and
attempt-cost discipline stay uniform across both seams. The typing travels as
data; the answer typing is contractual on the wire: whichever transport the
candidate's config names — strict JSON schema or the typed questions wire — an
answer malformed, out of range, or off the option set fails the call rather
than being coerced.

The seam serves two adoptions, both active wherever the candidate's key is
bound and with no enable switch:

- **The reviewer pre-gate** — one batched decision call per draft the reviewer
  receives, inside the existing reviewer stage; the deterministic validator
  runs first and free, and a pure refusal never spends. Its outcome is trace
  content — a citation screen, never a delivery decision: a cleared screen does
  not skip the paid reviewer and an unclear or vendor-failed one does not stop
  it (ADR-0076).
- **The retrieval rerank** — one batched choice call over a retrieval's fused
  candidates; an ordering only — no candidate is added or dropped — and
  **fail-open**: a doubtful, missing or vendor-failed read leaves the fused
  order standing.

A candidate serves production only when a committed multilingual benchmark
report passes for it over the product's own evidence languages; the bench runs
by hand (never in CI's spend path), the bench-only candidate role stays
bench-only, and a re-bench that stops passing withdraws the adoption. That
state is config: `benchAdoption` on the serving role alongside the prompt-wording
pin the committed report measured, and the boot posture report names the
**effective** state — `provisional` while the head ships pending the committed
report, or while the declared pin no longer matches the wording now serving;
`committed` when a committed report passed for that wording.

## Why

The candidate stages are the cheap-judgment ones — relevance screening,
reranking, citation screening, feedback triage — each touching the trust
surface, so an input-priced model fits and the quality claim must be measured:
the corpus evidence is Arabic and Indonesian, so the standing precedent applies
(the embedding default was decided by a benchmark, ADR-0036). Prompt-carried
typing would land decisions on an unmeasured chat chain; pinning the answer
shape on the wire makes a candidate measurable by the same bench.

## Consequences

- Every refused rerank read is persisted trace content — the rule and the item
  — never a silent reorder; the reviewer pre-gate is not a gate, so its clear,
  unclear and failed outcomes all ride the trace and the reviewer still runs.
- An answered question pays the paid reviewer plus one input-priced citation
  screen; the rerank adds one per retrieval with two or more fused candidates.
- Spend and verdict are trace content — identity, tokens, latency, and cost per
  call, failed attempts included — totalling exactly its recorded calls.
- Personal-data eligibility binds at the seam: a personal-data call never reaches
  a vendor whose config forbids it — refused before the wire, spending nothing.
- The gate cannot read as passed — it exits non-zero when no keyed candidate passes.
- **Revisit when** a serving stage beyond citation screening and rerank wants the seam.
