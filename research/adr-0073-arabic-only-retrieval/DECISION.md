# Decision brief — can an Arabic-only kitab be served without its translation?

**Status:** measurement complete; decision pending. Evidence: E0–E11 in `EXPERIMENTS.md`.
**Answer in one line:** an Indonesian question finds a passage that answers it in the top ten of an
Arabic-only al-Umm **90.6% of the time [81.0, 95.6]**, and an Arabic question does no better
(92.2%) — the language gap is closed; the remaining gap is passage-level ranking, and it costs
precision at rank 1, not recall at rank 10.

## What was measured

64 Indonesian questions (8 per printed volume, written against a passage chosen by a fixed stride
before any embedding), the same 64 information needs asked in Arabic against the same passages, and
24 Indonesian questions against an Indonesian hadith corpus that has a stored human translation.
Flat cosine over 7,009 Arabic al-Umm chunks, `google:gemini-embedding-001` at 1536 dimensions — the
model the corpus itself will use, no translation in the store.

| arm                                                  | n   | recall@1           | recall@5           | **recall@10 (audited)** | recall@10 (exact chunk) | MRR   |
| ---------------------------------------------------- | --- | ------------------ | ------------------ | ----------------------- | ----------------------- | ----- |
| Indonesian → Arabic, no translation                  | 64  | 28.1% [18.6, 40.1] | 62.5% [50.3, 73.3] | **90.6% [81.0, 95.6]**  | 75.0%                   | 0.432 |
| Arabic → Arabic (same passages)                      | 64  | 25.0% [16.0, 36.8] | 65.6% [53.4, 76.1] | **92.2% [83.0, 96.6]**  | 78.1%                   | 0.425 |
| Indonesian → Indonesian (hadith, stored translation) | 24  | 79.2% [59.5, 90.8] | 100%               | **100%**                | 100%                    | 0.896 |

"Audited" means the answer is in one of the ten chunks serving passes to the answer model, counting
a retrieved chunk that states the same ruling only where I read it and accepted it (15 chunk
acceptances across 10 Indonesian questions, 13 across 9 Arabic questions; four candidate questions
rejected outright — `data/duplicate-audit.json`). The
un-audited ≥6-token rule would have reported 93.8% and 95.3%; it overcounts by two in each arm and
is superseded. The exact-chunk column is the conservative lower bound (75.0% / 78.1%).

**Spend: ≈$0.353** for the whole study (probe $0.0020, 2,119,182-token al-Umm store $0.3179,
210,638-token hadith store $0.0316, query embeddings ≈$0.0014). 44% of the $0.80 research cap,
23% of the owner's $1.55 ingest approval. No database, store, snapshot or ingest was written.

## Did the harness prove itself?

Yes, on the tests that can fail independently of retrieval quality:

- a synthetic passage that exists nowhere else is rank 1 from both an Arabic query and an
  Indonesian canary query — the index, id mapping, cosine and cross-lingual bridge are wired
  correctly;
- 2,000 label permutations over the real rankings average 1.3% hits (p95 3.1%) against a 0.1%
  analytic chance — the rankings carry signal;
- off-topic questions top out at cosine 0.531 while real questions' top hit has median 0.705 — the
  score separates questions the corpus cannot answer.

The first self-proof did fail and taught the useful thing: a store-unique 12-token excerpt is found
at rank 1 only 2/8 times (ranks 3, 17, 11, 4, 1, 164, 3, 1); 40-token excerpts from the same
passages are 5/8 at rank 1 and all within rank 4. This embedder matches meaning, not substrings, so
a few lifted words are not a query. A user who quotes a phrase may not get that passage first; a
user who asks a question — the regime measured here — does. That is a real serving limitation, not
a harness defect.

## Failure modes (Indonesian arm, audited misses = 6/64)

| q_id  | what went wrong                                                          | target rank | top-1                                     |
| ----- | ------------------------------------------------------------------------ | ----------- | ----------------------------------------- |
| ID-23 | right kitab, wrong bab                                                   | 16          | pledge-benefit chapter, another bab       |
| ID-34 | right bab, wrong chunk (the question's specific ruling is absent)        | 194         | same page, general ihram chapter          |
| ID-39 | right kitab, wrong bab                                                   | 12          | another marriage chapter                  |
| ID-42 | right bab, wrong chunk                                                   | 92          | same page, a different aspect of the case |
| ID-52 | right kitab, wrong bab; top-1 is the 12-character heading `[باب الديات]` | 14          | heading fragment, no content              |
| ID-63 | right kitab, wrong bab                                                   | 41          | another manumission chapter               |

- **The near miss is the norm, not the exception.** Top-1 is in the labelled passage's bab 43.8% of
  the time and on its printed page 40.6%; the bab is somewhere in the top ten for 87.5% of
  questions, the page for 82.8%. The retriever usually finds the right chapter, not the exact
  paragraph.
- **Exact-chunk precision is the weak number:** 28.1% @1, 62.5% @5. The brief's C1 set @1 ≥ 0.50
  and @5 ≥ 0.75; both fail. Only the @10 clause is met, by 0.6 points.
- **Not a language effect.** The Arabic control fails the same way (25.0% @1, 65.6% @5, 92.2% @10).
  The limit is the corpus and the query-to-paragraph granularity: 7,009 chunks of repetitive fiqh,
  many chunks per ruling.
- **The translated-store control is easier, and smaller.** 1,003 Indonesian documents, same-language
  questions: 100% @5/@10 but still only 79.2% @1. Its size and its one-to-one hadith structure mean
  it is an optimistic ceiling, not the counterfactual for al-Umm.
- **Fragments waste slots.** 69 chunks are under 60 characters (one is `و`); 12.5% of top-tens
  contain one, and ID-52's top-1 is a heading-only fragment. Dropping them at retrieval did **not**
  move recall@10 at 60/100/150 characters (E10), so this is hygiene, not the fix.
- **One duplicate flip.** A rank-boundary near-tie moved Arabic @5 from 64.1% to 65.6% between two
  query-embedding runs; same-text cosine is 1.000000, but the API is not guaranteed bit-identical.

## What this means for ADR-0073

The ADR's sentence is: retrieval for the untranslated titles "rests on the model reading the
original directly for a question asked in another language… That is a claim about retrieval quality
and must be measured." The measured claim is stronger than "works": **an Indonesian question is
retrieved as well as an Arabic question** (90.6% vs 92.2%, a 1.6-point gap well inside the
intervals). The model does cross the language boundary; what it does not do is put the exact
paragraph first. Any serving decision has to be about the 10% no-evidence rate and the citation
precision, not about the language.

## Decisions

**D1 — Serve the Arabic-only titles, with evidence-gated answers, rather than holding them for
translation. (Recommended.)**
Nine in ten questions find an answering passage in the ten chunks the pipeline already passes; the
answer layer can answer from it or decline. The default under silence is **hold**: ADR-0073's
condition is not satisfied until the manager accepts this number. Choose hold instead if the
product cannot tolerate ~1 in 10 questions with no retrievable answer, or if a single-citation UI
must point at the exact passage (28% @1 makes that a wrong-citation generator).
_What would change this:_ a live-question sample at N ≥ 200 showing evidence recall below 85%, or a
product requirement of ≥95%.

**D2 — Do not add machine translation to the retrieval path.**
The Arabic control is the ceiling for any query-side translation, and it is only 1.6 points above
the Indonesian arm — inside the noise, for a new model call, new latency and new failure modes.
_What would change this:_ a control far above the Indonesian arm (e.g. 98% vs 85%), which would
locate the gap in the language rather than in the ranking.

**D3 — Keep the ten-chunk context and make the answer cite the chunk it used, not the first hit.**
The pipeline already retrieves ten; the measurement says rank 1 is the right paragraph only 28% of
the time while the right chapter is there 44% of the time. A UI that shows "the source" from rank 1
will mis-cite; one that shows the chunk actually used is honest.
_What would change this:_ an answer layer that can reliably pick the right paragraph from the ten
(the unmeasured step this brief does not cover).

**D4 — Before treating 90% as established, re-measure on live questions at N ≥ 200.**
64 questions give a ±7-point interval; 90.6% is statistically indistinguishable from 84% or 95%.
The current sample is also model-authored from the target passage, which flatters term matching
slightly (though the term/descriptive split shows no difference: 91.8% vs 93.3%).
_What would change this:_ the live sample itself, in either direction. If questions turn out to be
exact phrase or name lookups, add lexical/hybrid retrieval first — the 12-token proof is the warning.

**D5 — If precision becomes the binding constraint, rerank over the top 50; do not re-ingest.**
Four of the six misses sit at ranks 12, 14, 16 and 41 — already retrieved, just below the cut. A
reranker over 50 candidates could in principle recover them (to ~96.9% audited @10), but that is
unmeasured and adds a second model call per query. This is the only lever with measured headroom;
translation has none (D2).
_What would change this:_ a reranker experiment on this same 64-question set, priced per query.

**D6 — Add a minimum chunk length at ingest, but do not expect recall from it.**
69 fragments (down to one character) are real rows; one was a top-1. Removing them changed no
recall figure (E10). Treat it as citation hygiene, and preserve the section ordinal so ids stay
stable.

## Scope and caveats

- **Retrieval only.** Answer generation from Arabic, citation formatting and refusal behaviour are
  not measured here; the 90.6% is the gate in front of them.
- **One work.** al-Umm, 7,009 chunks, one transcription. The other six titles are unmeasured; a
  different work's density of repeated rulings could move the number.
- **No fusion, no filters, no reranking.** Flat cosine top-10 is the weakest form of the mechanism;
  the numbers are a floor for the pipeline as configured, not a ceiling for what a better pipeline
  could do.
- **Token costs are estimated** with the vendor's `countTokens` (the embeddings response has no
  `usage`), not metered; the price is from the catalog row. The dollar figures are good to a few
  percent, not to the cent.
- **The duplicate audit is judgment.** The criteria and every accepted chunk with its reason are in
  `data/duplicate-audit.json`; a reader who rejects it should use 75.0% / 78.1% as the lower bound.
  The conclusion (no language gap; precision limited) holds at both bounds.

## Evidence index

- `BRIEF.md` — pre-registered claim, bars, kill conditions (E0).
- `EXPERIMENTS.md` — E0–E11, commands, results, costs, and the two corrections (E8 audit, E9 proof).
- `RESULTS.md` — generated tables, proofs, audit and misses.
- `data/questions.jsonl`, `data/hadith-questions.jsonl` — labels.
- `data/duplicate-audit.json` — per-chunk verdicts and reasons.
- `data/proofs.jsonl` — the proof set (not committed: it quotes short passage spans);
  `scripts/make-proofs.mjs` regenerates it from the staged corpus for $0.
- `scripts/` — every step, including the cost guard and the resumable embedder.
- `.scratch/adr-0073-retrieval/` (gitignored) — vectors, chunk dump, `results.json`; enough to
  re-run `measure.mjs` for $0, or to re-embed for ≈$0.35.
