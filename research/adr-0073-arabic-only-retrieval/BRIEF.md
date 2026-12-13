# Research brief — ADR-0073: can Indonesian questions retrieve Arabic-only kitab?

**Status:** written before the first paid embedding call. The design and the kill
condition below are fixed in advance; the experiment log may add cases but never
moves the bars.

## The decision it unblocks

ADR-0073 (`adr/0073-human-translations-only.md`) stores a work with a translation
only when a human made it. Seven classical Arabic titles are staged with no
translation, so their store rows carry Arabic alone. ADR-0073 itself says the
consequence — "retrieval for those works rests on the model reading the original
directly for a question asked in another language" — "must be measured, not
assumed, before a work is served without its translation".

This research measures whether that consequence holds, and at what rate. It feeds
the decision to serve Arabic-only kitab as-is, to require a retrieval-side
compensation (e.g. query translation or human translation), or to hold those
titles out of serving.

## Falsifiable claim

**C1.** With `google:gemini-embedding-001` at 1536 dimensions — the configured
`embedder` role, the model the corpus will use — an Indonesian question retrieves
the Arabic passage that answers it from the full al-Umm chunk store
(7,009 chunks, Arabic only, no Indonesian text) with **recall@10 ≥ 0.90**,
**recall@5 ≥ 0.75** and **recall@1 ≥ 0.50**.

**C2 (attribution).** The cross-lingual rate is not a property of the task: an
Arabic question written for the same passage reaches the same passage at a rate
within **10 points** of the Indonesian question, on the same store and sample.

## Kill condition

C1 is refuted if, on a labelled sample of **N ≥ 60** questions:

- recall@10 < 0.80, **or**
- recall@10's 95% Wilson interval lower bound < 0.75, **or**
- the cross-lingual recall@10 sits more than 0.15 below the Arabic control at
  the same k and N (a gap bigger than the sample can explain).

C2 is separately refuted if the Arabic control is itself below 0.90 recall@10
(then the task, not the language, is the limit) or the gap exceeds 0.15.

## Why 0.90 recall@10 is the bar

Serving retrieves at most `SEARCH_HITS_TRACE_LIMIT = 10` chunks
(`packages/contracts/src/trace-primitives.ts`); the answer is written from those
ten. A relevant passage at rank 11 is absent from the context, so the rate that
decides whether a work can be served is the fraction of questions whose answer
is in the top ten. Recall@1 and @5 are reported as citation-cleanliness
diagnostics, not as the gate.

## Evidence that would settle it

Measured, on this corpus, with this model:

1. Recall@{1,5,10} for 64 Indonesian questions against 7,009 Arabic chunks
   (the real store shape), with 95% Wilson intervals.
2. The same recall for 64 Arabic questions over the same ground-truth passages
   (monolingual control).
3. A translated-corpus ceiling: Indonesian questions against the Indonesian side
   of human-translated hadith editions (a store that _does_ carry translations),
   same-language retrieval, with its own interval.
4. Harness self-proofs: self-retrieval from words lifted out of a passage must
   rank 1; a planted unique passage must rank 1; a shuffled-label permutation
   must reproduce the chance floor; off-topic questions must not score like
   on-topic ones.
5. Failure-mode audit: for every miss at 10, what the top hit actually was —
   same work, same kitab, same bab, adjacent page, or nothing relevant.

**Not measured (stated as scope, not approximated):** multi-sub-query fusion,
reranking, metadata filters, and answer generation. The number is for one query
vector against a flat top-10, which is the retrieval mechanism the ADR's claim
rests on and the weakest form of it.

## Sampling design

- **Store:** all 7,009 chunks the al-Umm ingest pass would write, emitted by the
  repository's own parser/chunker (`readKitabTranscription`), not a re-chunking
  of my own. The chunk id is the store's upsert identity.
- **Questions:** 64, allocated 8 per volume across all 8 volumes, each from a
  different kitab (book) section where the volume allows, chosen by a
  deterministic stride over each volume's chunks _before_ any retrieval is run.
  A stride candidate is skipped only when it is not a self-contained answer
  (e.g. a fragment, a bare heading, a passage whose only content is a chain of
  transmitters); the skip is recorded. The question is written from the passage
  and the ground-truth chunk is the passage's chunk id. No question quotes
  Arabic and none is a translation of the chunk's own wording.
- **Duplicate answers:** where the same answer text occurs in more than one
  chunk, every chunk containing a distinctive sentence of the ground-truth
  passage is accepted as a hit, so repetition does not manufacture misses.
- **Arabic control:** one Arabic question per ground-truth passage, written to
  ask the same information need naturally (not a quote), so the two arms differ
  in query language, not in target.

## Budget and stop rules

- **Spend cap:** $0.80 in total. Projected corpus embedding is ~$0.4–0.6 at
  $0.15/MTok; queries and the hadith control are cents. The cap is checked
  before the corpus run by measuring the metered prompt tokens of a small probe
  batch and multiplying by the corpus's character count. Stop before the corpus
  run if the projection exceeds the cap.
- **No second full re-embed** under this brief. If the harness is broken, fix
  the harness and re-use stored vectors; a model or dimension change is a new
  experiment with a new brief.
- **Prototype count:** one harness, three arms (cross-lingual, Arabic control,
  translated-corpus control), plus the self-proofs in the same harness.
- **Wall clock:** under two hours of agent time including question authoring.

## Deliverables

- This brief.
- `EXPERIMENTS.md` — one entry per experiment, stable IDs `E1…`, appended as each
  ends, including the negative and the harness-bug entries.
- `DECISION.md` — numbered decisions with evidence IDs, defaults under silence,
  and what would change the answer.
- `scripts/` — the harness, re-runnable with one command per experiment.
- `data/` — the labelled sets (question text, ground-truth chunk id and citation;
  no corpus bytes, no Arabic passage text committed).

The measurement runs entirely in memory and in the gitignored
`.scratch/adr-0073-retrieval/`; no database, store, snapshot or ingest is
written.
