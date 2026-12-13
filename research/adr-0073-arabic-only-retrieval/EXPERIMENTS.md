# Experiment log — ADR-0073 Arabic-only retrieval

Stable IDs; appended as each experiment ends, never rewritten. Commands are run from the
repository root. Every paid command exports `GOOGLE_EMBEDDING_API_KEY` from the owner's
`GEMINI_PAID_API_KEY`; the value never appears in argv, in this file, or in a report.

---

## E0 — Is the question falsifiable before anything is measured?

**Setup:** wrote `BRIEF.md` before the first paid call: claim C1 (Indonesian → Arabic
recall@10 ≥ 0.90, recall@5 ≥ 0.75, recall@1 ≥ 0.50), attribution claim C2 (within 10 points
of the Arabic control), kill condition (recall@10 < 0.80 or CI lower bound < 0.75 or a >0.15
gap), the $0.80 cap, the 64-question stratified sample, and the self-proofs.

**Command:** none (design artifact).

**Result:** the bar that decides serving is recall@10 because
`SEARCH_HITS_TRACE_LIMIT = 10` (`packages/contracts/src/trace-primitives.ts`): the answer is
written from at most ten retrieved chunks. A passage at rank 11 is not in the context.

**Verdict:** confirmed. The sample size (64) gives a 95% Wilson half-width of roughly ±7
points at p≈0.90, so a pass near the bar is distinguishable from a fail near it.

**Cost:** $0, ~20 min.

---

## E1 — Does the repository's parser produce the store the claim is about?

**Setup:** read the staged OpenITI transcription through the domain pack's own
`readKitabTranscription` (edition and volume gates on), emitted every child row with its
store identity (parent key + ordinal), citation and metadata. No store write.

**Command:** `bun run ingest:kitab -- --work al-umm --source .scratch/corpus/al-umm-openiti/0204Shafici.Umm.Shamela0001655-ara1 --check`
then `bun research/adr-0073-arabic-only-retrieval/scripts/dump-chunks.mjs`.

**Result:** edition confirmed; 2,233 pages, 1,946 sections (47 kitab, 1,899 bab), 11,920
paragraphs; 1,924 parents, **7,009 chunks**, 5,949,009 citable characters, mean 849 chars,
longest 3,460; no quarantine. Chunks per volume: 863 / 915 / 832 / 977 / 1,017 / 887 /
1,232 / 286. Chunk ids are `kitab/al-umm/v<N>/s<seq>:<ordinal>`; the `<N>` in the id is the
section key's volume and can differ from the printed page's Jilid (e.g. the zakat opening at
Jilid 2 p.3 is `v1/s0302:1`). The citation, not the id, is the reader-facing address.
69 chunks are shorter than 60 characters, down to a one-character row (`و`) and a
12-character heading (`[باب الديات]`); the ingest path has no minimum-length filter, so these
are real rows the store would hold.

**Verdict:** confirmed; this is the store shape measured (not a re-chunking of my own).

**Cost:** $0, ~3 min.

---

## E2 — Does the embedding wire answer at the configured model, dimensions and price?

**Setup:** resolved the `embedder` role from `packages/infra/src/providers/models.json`
(`google:gemini-embedding-001`, 1536 dims, $0.15/MTok) and called the same
`POST /embeddings` body the infra adapter builds. 48-chunk deterministic stride sample for
the token ratio; the same text embedded twice for determinism; `countTokens` for the
invoice's own tokeniser because the embeddings response carries **no `usage` block**.

**Command:** `bun research/adr-0073-arabic-only-retrieval/scripts/probe.mjs --sample 48`

**Result:** 1536 dimensions on every vector; norm 0.6952 (MRL truncation, not normalised);
same-text cosine 1.000000. 13,258 vendor tokens over 37,353 chars = **0.3549 tokens/char**;
projected corpus 2,111,529 tokens = **$0.3167**. Probe spend $0.0020.

**Verdict:** confirmed. The wire is usable and the projection is 40% of the cap. Reported
caveat: prompt tokens are **counted with the vendor's tokeniser**, not metered — the
embeddings response reports none, so every cost line in this log is an estimate from
`countTokens`, and the price comes from the catalog row.

**Cost:** $0.0020, ~1 min.

---

## E3 — Is the labelled set built before retrieval, and is it answerable?

**Setup:** 64 Indonesian questions, 8 per printed volume, dealt round-robin across each
volume's kitab sections, each written against a passage chosen by a fixed stride _before_
any embedding. The Arabic control asks the same information need in Arabic for the same 64
passages. A question quotes no Arabic; the self-proof excerpts are separate. Skipped stride
candidates, with reasons: three chunks are cut mid-sentence by the page boundary
(`v5/s0060:0`, `v6/s0021:0`, `v6/s0261:0`), one candidate's heading is not the subject of its
text (`v7/s0132:2`), and one is a disputed-paternity passage not suitable for a user
question (`v3/s0112:4`). Replacements came from the same stride list.

The translated-corpus control uses the Indonesian edition of Bukhari through the repo's own
hadith parser/alignment: 7,580 aligned pairs, 0 unmatched, a deterministic 1,003-document
Indonesian store (mean 846 chars), 24 Indonesian questions authored from 24 distinct
hadiths. The three missing authoring candidates were force-included in the store so no label
can be unanswerable by sampling.

**Command:** `bun research/adr-0073-arabic-only-retrieval/scripts/select-candidates.mjs`,
`bun research/adr-0073-arabic-only-retrieval/scripts/dump-hadith.mjs`,
`bun research/adr-0073-arabic-only-retrieval/scripts/make-proofs.mjs`.

**Result:** 64/64 targets resolve to a real chunk id; 8 per volume; 49 questions use the
standard Indonesian fiqh term, 15 are descriptive paraphrases. Hadith: 24/24 targets in the
store. Proof set: 8 store-unique 12-token excerpts, 8 longer 40-token excerpts, 8 formulaic
excerpts (diagnostic), 8 off-topic questions, 1 planted synthetic passage with an Arabic
query and an Indonesian canary.

**Verdict:** confirmed. Note for the reader: the questions are authored by the same model
that runs the experiment, from the Arabic passage — they test whether the embedding bridges
the two languages, not whether an independent user would phrase the same need identically.
The style split is the check on that, and it shows no material difference (91.8% vs 93.3%
audited@10, E7).

**Cost:** $0, ~50 min (authoring dominates).

---

## E4 — Embed the al-Umm store

**Setup:** all 7,009 chunks, `textPrimary` only, batched by 24,000 characters / 64 texts,
each finished batch appended to a parts file so a crash resumes without re-paying; cost guard
aborts above $0.80. A first sequential run was stopped after 41 batches because vendor
latency made it a ~40-minute job; the rest ran with four requests in flight, reusing the
completed parts (the batching is deterministic, so batch indices stayed valid).

**Command:** `GOOGLE_EMBEDDING_API_KEY=… bun research/adr-0073-arabic-only-retrieval/scripts/embed-store.mjs --name al-umm --input .scratch/adr-0073-retrieval/al-umm-chunks.jsonl --text-field text`

**Result:** 7,009 vectors × 1536 dims (43.1 MB float32), 2,119,182 vendor-tokenised prompt
tokens, 0.3562 tokens/char, **$0.3179**. 255 batches, 214 requests in the resumed run.

**Verdict:** confirmed — the store is the full 7,009-chunk corpus, no subset.

**Cost:** $0.3179, ~10 min wall clock including the restarted first attempt.

---

## E5 — Embed every query

**Setup:** 64 Indonesian + 64 Arabic al-Umm questions, 24 Indonesian hadith questions, 26
proof queries, and the planted passage. One embedding request per set.

**Command:** `GOOGLE_EMBEDDING_API_KEY=… bun research/adr-0073-arabic-only-retrieval/scripts/embed-queries.mjs`

**Result:** 187 vectors (last run), 3,291 tokens = $0.0005 in the last run; the script ran
three times while the proof set was being corrected, so the total query spend is ≈ $0.0014.
Same-text determinism was 1.000000 in E2; a rank-boundary near-tie did flip once between
query runs (Arabic recall@5 64.1% → 65.6%), which is expected at the last bit of cosine and
does not move any headline.

**Verdict:** confirmed.

**Cost:** ≈ $0.0014.

---

## E6 — Embed the translated-corpus control store

**Setup:** the 1,003 Indonesian hadith documents, same batcher and guard.

**Command:** `GOOGLE_EMBEDDING_API_KEY=… bun research/adr-0073-arabic-only-retrieval/scripts/embed-store.mjs --name hadith-id --input .scratch/adr-0073-retrieval/hadith-id-docs.jsonl --text-field text`

**Result:** 1,003 vectors, 210,638 tokens, **$0.0316**.

**Verdict:** confirmed. Reported provenance: fawazahmed0/hadith-api `ind-bukhari`, the
edition the repo's hadith ingestion already uses; that it is a human translation is the
dataset's claim, not independently verified here. The control measures same-language
retrieval, not translation quality.

**Cost:** $0.0316.

---

## E7 — Score: recall, controls, proofs, failure modes

**Setup:** flat cosine top-10 over the full store, no filters, no reranking, no fusion — the
weakest form of the mechanism the ADR relies on. 2,000-draw permutation floor. Duplicate
candidates (≥6 shared tokens) are recorded but **not counted** until E8 read them.

**Command:** `bun research/adr-0073-arabic-only-retrieval/scripts/measure.mjs`

**Result (audited recall@10, 95% Wilson):**

| arm                              | n   | recall@1 exact     | recall@5 exact     | recall@10 audited      | recall@10 exact |
| -------------------------------- | --- | ------------------ | ------------------ | ---------------------- | --------------- |
| Indonesian → Arabic              | 64  | 28.1% [18.6, 40.1] | 62.5% [50.3, 73.3] | **90.6% [81.0, 95.6]** | 75.0%           |
| Arabic → Arabic                  | 64  | 25.0% [16.0, 36.8] | 65.6% [53.4, 76.1] | **92.2% [83.0, 96.6]** | 78.1%           |
| Indonesian → Indonesian (hadith) | 24  | 79.2% [59.5, 90.8] | 100% [86.2, 100]   | **100% [86.2, 100]**   | 100%            |

Near misses, Indonesian arm: top-1 sits in the labelled passage's bab 43.8% and on its
printed page 40.6%; the bab appears anywhere in the top ten 87.5%, the page 82.8%. Top ten
contains a sub-60-char fragment for 12.5% of queries. Query style did not matter (term 91.8%
vs descriptive 93.3% audited@10). Volumes ranged 87.5%–100%.

**Verdict:** the language gap is not the limit (Indonesian 90.6% vs Arabic 92.2%, 1.6 points,
inside the interval). The limit is passage-level ranking in a 7,009-chunk repetitive corpus:
even the Arabic control is only 25% exact @1 and 65.6% @5. C1's @10 point bar (90%) is met by
0.6 points; its @5 (75%) and @1 (50%) clauses are not met. The kill condition (recall@10 <
0.80, CI lower < 0.75) is not met.

**Cost:** $0, ~2 min.

---

## E8 — The duplicate rule was too generous; adjudicate every hit by reading it

**Setup:** the ≥6-shared-token rule counted 12 Indonesian and 11 Arabic rankings as hits
without reading. Twelve of the shared runs were exactly six tokens — often an isnad or a
Qur'anic phrase, not the answer. I read every candidate chunk in full and recorded a verdict
in `data/duplicate-audit.json`: accepted only if the chunk states the ruling, or the
operative hadith/verse with its application, that the question asks for.

**Result:** Indonesian 10 of 12 candidate queries accepted (58/64 = 90.6%); Arabic 9 of 11
accepted (59/64 = 92.2%). Rejected outright: Indonesian ID-34 (retrieved chunks are about
ihram at the miqat, not marriage while in ihram) and ID-52 (the diya chunk stops before the
amounts); Arabic ID-13 (sacrifice animals' quality, not the number seven) and ID-52 (same).
The heuristic 93.8% / 95.3% is therefore an overcount by two questions in each arm and is
reported only as a superseded intermediate.

**Verdict:** the audited figures are the ones this brief stands behind; the audit table is in
`RESULTS.md` and the JSON, with the reason per accepted chunk. A reader who rejects the
audit should use the exact-chunk figures (75.0% / 78.1%) as the lower bound.

**Cost:** $0, ~35 min (reading).

---

## E9 — The harness proof as first written failed; the fix was the proof, not the harness

**Setup:** the first self-proof used a 12-word span from the middle of each target passage
(the set is regenerated by `make-proofs.mjs`; it is kept out of git because it quotes passages).
Six of eight came back at ranks 2–38, and the first reading was "the harness is broken".

**Result after reading the failures:** every near miss landed on another chunk that repeats
the same ruling (the next chunk of the same page, the same hadith elsewhere, or the same
Qur'anic verse). One span was an isnad formula (`ثم رجع. قال الشافعي أخبرنا سفيان…`) that
occurs in hundreds of chunks; another was a verse citation. The failure is the proof design:
a short, formulaic span identifies a family of passages, not a passage. The corrected proof:

- planted synthetic passage (a phrase that exists nowhere else), Arabic query → **rank 1**;
  the same passage asked in Indonesian → **rank 1** (canary, not an assertion).
- store-unique 12-token excerpts → 2/8 rank 1 (3, 17, 11, 4, 1, 164, 3, 1); 40-token excerpts
  from the same passages → 5/8 rank 1, all within rank 4. Even a store-unique 12-token
  fragment can rank 164th, because this embedder matches meaning, not substrings; a 40-token
  excerpt is enough of a query to be found.
- permutation floor over the real rankings: mean 1.3%, p95 3.1%, against an analytic chance of
  0.1% — the rankings carry signal.
- off-topic questions: top-1 cosine median 0.487, max 0.531, against real-question median
  0.705 — the score discriminates.

**Verdict:** the harness is sound (planted passage, permutation floor, score separation,
duplicate audit all agree), and the embedder does semantic, not lexical, matching. The
practical consequence: a user who quotes a few words may not get that passage first; a user
who asks a question does. This is the regime the main measurement covers.

**Cost:** $0 for the reading; ~$0.001 for re-embedding the corrected proof queries.

---

## E10 — Negative result: dropping the 69 fragments does not move recall

**Setup:** the 12-character `[باب الديات]` fragment was the top-1 of the diya miss, so
dropping sub-60-char chunks before ranking looked like a cheap recall lever. Re-ranked the
same vectors with a minimum chunk length of 60, 100 and 150 characters.

**Result:** audited recall@10 unchanged at 90.6% (Indonesian) and 92.2% (Arabic) at every
threshold; exact recall@10 unchanged at 75.0% / 78.1%. The miss ranks (14, 16, 41, 92, 194)
are too deep for a 69-row removal to cross the top-ten boundary.

**Verdict:** the fragment rows are ingest hygiene (they waste slots and one won a top-1), not
a recall fix. Do not present it as one.

**Cost:** $0, ~3 min.

---

## E11 — Where the remaining headroom is (measured ranks, not a mitigated experiment)

**Setup:** read the rank of every audited miss; a reranker can only recover what is already
retrieved, so the depth of the misses bounds any second-stage fix.

**Result:** the six Indonesian misses sit at ranks 12, 14, 16, 41, 92 and 194. Four are
inside the top 50, two are beyond rank 100. A reranker over a 50-candidate pool could in
principle recover up to four of the six (to ~96.9% audited@10), but that is not measured, and
a second model call per query is a new cost/latency decision.

**Verdict:** headroom exists and is not in translation. The Arabic control's 92.2% is the
ceiling for any query-side translation, i.e. +1.6 points, inside the interval.

**Cost:** $0.

---

## Total spend

| item                                 | tokens (vendor countTokens) | cost         |
| ------------------------------------ | --------------------------- | ------------ |
| E2 wire probe                        | 13,258                      | $0.0020      |
| E4 al-Umm store (7,009 chunks)       | 2,119,182                   | $0.3179      |
| E6 hadith control store (1,003 docs) | 210,638                     | $0.0316      |
| E4/E5 query embeddings (three runs)  | ≈ 9,000                     | ≈ $0.0014    |
| **total**                            | **≈ 2.35M**                 | **≈ $0.353** |

Budget: $0.80 projected cap, $1.55 owner's full-ingest approval. Spent 44% of the research
cap and 23% of the ingest approval. No database, store, snapshot or ingest was written; all
vectors live in the gitignored `.scratch/adr-0073-retrieval/`.
