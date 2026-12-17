# EXPERIMENTS — AC3 retrieval ablation

Append-only log. Each entry names what was pre-registered, the exact command, the observed
result, the verdict and the recorded spend. Paid calls are also in `data/paid-ledger.jsonl`.
The pre-registered claim, kill condition and predictions are in `BRIEF.md` and are not edited
after the run (the row-count correction is disclosed in the brief's opening note).

## E0 — harness proof on known cases (preflight)

**Pre-registered expectation (from BRIEF §3):** the instrument must reproduce a known hit and
a known miss on the real store/provider path. I chose `gs-v0-021` ("Apa isi hadits pada HR.
Bukhari no. 191?") because its required label is exact and the citation-label lookup should
return it in both arms; a fabricated label (`HR. Bukhari no. 99999`, absent from the corpus)
and an impossible source type must score 0.

**Setup.** Real router, real retriever (including the decision rerank), real staging store
through the read-only tunnel, production catalog-default providers. Tail stages stubbed (no
generator/reviewer call). Scoring via `@app/eval`'s `citationAddressRecall` and
`sourceTypeRecall`, with `CITATION_GRAMMAR`, over the runner's `retrieval` event.

**Command.**

```bash
DATABASE_URL="postgres://kajianq:<password>@127.0.0.1:15433/kajianq?options=-c%20default_transaction_read_only%3Don" \
AC3_HEAD=65ff1d6 AC3_BUDGET_MICRO_USD=500000 \
bun --env-file=/home/ahaqqu/Projects/KajianQ/.env \
  research/ac3-ablation/prototype/run.ts --mode=preflight
```

**Observed (reported + measured).** Synthetic metric checks 4/4 passed (source-type hit/miss,
address hit/miss). Runtime: router `glm-5.3-flash`, embedder `gemini-embedding-001`, decider
`clef:27b`; `model_role_assignments` in the staging store read as 0 rows, so the catalog's own
chains apply; local `GEMINI_PAID_API_KEY` is the value serving binds as
`GOOGLE_EMBEDDING_API_KEY` (the harness maps it in-process; no key reaches argv or the diff).

| arm | route                                                                                                                | chunks | required `HR. Bukhari no. 191`                   | fabricated `99999` | impossible source type | rerank                         | paid calls                | cost µUSD |
| --- | -------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------ | ------------------ | ---------------------- | ------------------------------ | ------------------------- | --------- |
| A   | baseline: 1 sub-query, no filters                                                                                    | 21     | present (address recall 1, source-type recall 1) | 0                  | 0                      | applied on 17 fused candidates | 2 (embed, rerank)         | 2367      |
| B   | router: 4 sub-queries, filters `{sourceType:[hadith], grade:[sahih], chainGrade:[sahih]}`, 2 `filter_relaxed` events | 46     | present (1, 1)                                   | 0                  | 0                      | applied on 42 fused candidates | 3 (router, embed, rerank) | 3660      |

Ledger total after E0: **6027 µUSD** (2 embeds, 2 reranks, 1 router call). The staging store
logged eight queries at 1–2 s each; the tunnel is slow but the reads are read-only.

**Verdict.** The harness can report both a hit and a miss, and the real router/retriever/store
path works end to end without a write. The known-good and known-bad cases are reproduced.
**Instrumentation defect found and fixed before E1:** the harness read the rerank event's
outcome from `detail.applied`, but the contract field is `detail.outcome`; the preflight's
rerank objects therefore show `applied: null`, though every `items` entry carries `rankAfter`
so the rerank applied. The fix (`outcome`) plus capture of `filter_relaxed` and expansion
event details was made before E1 and is used by E1. The preflight result file is left as run.

## E1 — A/B ablation over the whole Golden Set v0

**Predicted (BRIEF §3).** Source-type recall 1.000 in both arms; citation-address recall A≈0.90
(range 0.85–0.95), B≈1.00 (range 0.95–1.00); no question where B<A; `QS. 98:5` retrieved in both
arms; no generator/reviewer call. The one predicted B<A mechanism was a router filter excluding a
row the baseline gets.

**Setup.** All 21 fixture rows at `65ff1d6`, arm A (verbatim single query, no router, no filters)
and arm B (real router, production cheap provider and prompt) through the real retriever; the
retrieval rerank was active; tail stages stubbed; same read-only tunnel and eval-package scorers
as E0. B made one router call per question and produced four sub-queries on every row (rule
verbatim + three model sub-queries). B's intent counts: factual 14, ruling 5, aqidah 1, comparison
1; B returned no source-routing filters on `gs-v0-012` and `gs-v0-019`, and no question's
sourceType filter excluded an expected source type. Three rows recorded `filter_relaxed` events
(`gs-v0-011`, `gs-v0-018`, `gs-v0-021`): in each, the `grade: sahih` probe had 0 hits and was not
adopted, then the `chainGrade: sahih` probe had 10 hits and was adopted; `sourceType` was never
dropped. So the retained effective filter kept `grade: sahih` on those three rows. No
generator/reviewer provider was called. Wall clock 8m33s.

**Command.**

```bash
DATABASE_URL="postgres://kajianq:<password>@127.0.0.1:15433/kajianq?options=-c%20default_transaction_read_only%3Don" \
AC3_HEAD=65ff1d6 AC3_BUDGET_MICRO_USD=500000 \
bun --env-file=/home/ahaqqu/Projects/KajianQ/.env \
  research/ac3-ablation/prototype/run.ts --arms=A,B
```

**Result — means (21 rows; eval-package metric definitions).**

| arm        | source-type recall | citation-address recall | paid µUSD | paid calls |
| ---------- | ------------------ | ----------------------- | --------- | ---------- |
| A baseline | 0.97619            | 0.90476                 | 20,250    | 42         |
| B router   | 0.97619            | 0.95238                 | 57,441    | 63         |

| question  | A source | A address | B source | B address | note                                                   |
| --------- | -------- | --------- | -------- | --------- | ------------------------------------------------------ |
| gs-v0-001 | 1        | 1         | 1        | 1         | both retrieve required QS. 2:255                       |
| gs-v0-002 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-003 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-004 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-005 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-006 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-008 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-009 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-010 | 0.5      | 0         | 0.5      | 0         | both miss required QS. 2:275; no quran chunk retrieved |
| gs-v0-011 | 1        | 0         | 1        | 1         | B retrieves required HR. Muslim no. 534; A does not    |
| gs-v0-012 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-013 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-014 | 1        | 1         | 1        | 1         | required QS. 98:5 in both; see #431 below              |
| gs-v0-015 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-016 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-017 | 1        | 1         | 1        | 1         | —                                                      |
| gs-v0-018 | 1        | 1         | 1        | 1         | no required citations; filter relaxation               |
| gs-v0-019 | 1        | 1         | 1        | 1         | trap; empty expectations, trivially 1                  |
| gs-v0-020 | 1        | 1         | 1        | 1         | trap; empty expectations, trivially 1                  |
| gs-v0-021 | 1        | 1         | 1        | 1         | filter relaxation                                      |
| gs-v0-022 | 1        | 1         | 1        | 1         | —                                                      |

Questions where B<A: **none** on either dimension. Questions where B>A: **one**, `gs-v0-011`
on citation-address recall (A 0, B 1). The remaining 19 rows are 1/1 in both arms.

**Result — the two non-trivial rows.**

- `gs-v0-011` ("Sebutkan hadits tentang kebersihan itu sebagian dari iman!"): A retrieved 18
  chunks (11 hadith, 7 kitab) and **not** HR. Muslim no. 534; B retrieved 49 hadith-only chunks
  (its source-routing filter was `hadith`, grade `sahih`; it generated the exact ath-thuhur
  shathrul iman / Abu Malik al-Asy'ari sub-query) and **did** retrieve HR. Muslim no. 534. This
  is the one address-recall gain for the router.
- `gs-v0-010` ("Bagaimana hukum riba dalam transaksi? Sebutkan ayat dan haditsnya."): both arms
  retrieved **no quran chunk at all** (A: 19 chunks, hadith+kitab; B: 57 chunks, hadith+kitab), so
  source-type recall is 0.5 and QS. 2:275 is absent. The required chunk exists in staging
  (`doc_children` id `9769425c-7700-436d-86cb-09ebb481bd03`, citation `QS. 2:275`, sourceType
  `quran`, text the riba verse). B's sourceType filter included `quran` and no relaxation dropped
  any source type; A was unfiltered. So the miss is a shared semantic-ranking recall gap, not a
  router filter and not corpus absence. B's model sub-query named Al-Baqarah 275, but the
  deterministic citation-label lookup reads the caller's verbatim question, which does not name
  the address; I did not run a further search-hit probe to separate ranking from any final-cap
  effect. This is the only source-type miss in the run and it is pre-existing in the baseline.

**Verdict.** The claim (B ≥ A on both means) is **confirmed**: source-type recall is equal at
0.97619 and citation-address recall is higher for B (0.95238 vs 0.90476). The kill condition is
not met. The pre-registered absolute source-type prediction (both 1.000) was **wrong**: both arms
score 0.97619 because of the shared `gs-v0-010` miss. The address prediction is confirmed for A
(0.905) and B lies at the lower edge of its predicted range (0.952). The predicted B<A mechanism
(a source-type filter excluding a row) did not occur; the one difference is a model-sub-query
retrieval gain on `gs-v0-011`. The current head's absolute 0.976 source-type recall should not be
compared directly with older-head draws that reported 1.000: the head and the fixture changed
(this fixture has no gs-v0-007 and adds gs-v0-022).

**#431 attribution (non-required question).** On the current `gs-v0-014` wording, `QS. 98:5` is
in both arms. A: 32 chunks, with 98:5–98:8 added by `scope_expansion` (and the required verse
labelled `QS. 98:5`); B: 55 chunks, with the required verse in the fused block plus 98:1–98:4 and
98:6–98:8 from scope expansion. The refusal's cause is not a router retrieval miss on this wording; the #429
trace already had the verse in the generated context. The #429 probe wording was different (see
E3 if run).

**Cost.** E1 = **77,691 µUSD** across 105 paid calls (A 20,250 / 42 calls; B 57,441 / 63 calls),
8m33s wall clock. Ledger total including E0 = 83,718 µUSD. No generator or reviewer call.

## E2 — Arm C: B's sub-queries without router filters

**Expected before the run (design expectation; the brief fixed C as optional, not a numeric
prediction).** If B's one gain (`gs-v0-011`, required HR. Muslim no. 534) came from its
sourceType/grade filters, C would lose it; if it came from the model sub-queries, C would keep
it. I expected the sub-queries to drive it (the B route's sub-query names the exact hadith), so C
would match B on `gs-v0-011`. I expected C to match A/B on `gs-v0-010`'s shared miss, because the
quran chunk's absence was not filter-caused (B's sourceType filter included quran; A was
unfiltered). C's mean address recall should equal B's 0.95238 and its source-type mean 0.97619.
C is exploratory: it reuses B's already-sampled routes and makes no router call.

**Setup.** Same harness and question set as E1. C = the four sub-queries B produced (verbatim +
the same three model sub-queries, read from `data/results.json`), passed to the real retriever
with `filters: {}`; every deterministic arm and the rerank unchanged. A/B arms in the results
file were preserved.

**Command.**

```bash
DATABASE_URL="postgres://kajianq:<password>@127.0.0.1:15433/kajianq?options=-c%20default_transaction_read_only%3Don" \
AC3_HEAD=65ff1d6 AC3_BUDGET_MICRO_USD=500000 \
bun --env-file=/home/ahaqqu/Projects/KajianQ/.env \
  research/ac3-ablation/prototype/run.ts --arms=C
```

**Result.**

| arm                       | source-type recall | citation-address recall | paid µUSD | paid calls |
| ------------------------- | ------------------ | ----------------------- | --------- | ---------- |
| A baseline                | 0.97619            | 0.90476                 | 20,250    | 42         |
| B router                  | 0.97619            | 0.95238                 | 57,441    | 63         |
| C sub-queries, no filters | 0.97619            | 0.95238                 | 56,878    | 42         |

All 21 rows are identical between B and C on both metrics. The two non-trivial rows:

- `gs-v0-011`: B and C both have citation-address recall 1 (HR. Muslim no. 534 present); A has 0. The gain therefore comes from the router's model sub-queries, not from its sourceType or
  grade filters. B filtered its candidates to 49; C's unfiltered set is 55; both contain the
  required label.
- `gs-v0-010`: B and C both have source-type 0.5 and address 0; the required QS. 2:275 is absent
  from both. C's unfiltered set is the same 57 chunks as B's. The miss is not a filter effect.

**Verdict.** The router's filters did not change retrieval recall on Golden Set v0 in this
sample. The single B>A difference (`gs-v0-011`) is attributable to decomposition; the shared
residual (`gs-v0-010`) is present with and without filters. The claim is settled and unchanged.

**Cost.** E2 = **56,878 µUSD** across 42 paid calls (21 embeds + 21 reranks), 3m25s wall clock.
Ledger total after E2 = 140,596 µUSD of the 500,000 µUSD cap.

## E3 — the exact #429/#431 probe wording (optional attribution diagnostic)

**Predicted (BRIEF §1/§3).** Retrieval does **not** explain the #431 refusal: `QS. 98:5` is
retrieved in both arms on the #429 wording, as it was in the recorded #429 trace. This is the
optional legacy-wording diagnostic the brief allowed; the current fixture's gs-v0-014 row is a
different wording (E1).

**Setup.** The exact #429 request message, `"Jelaskan perbedaan niat dan ikhlas berdasarkan QS.
98:5!"`, with the current fixture's expected source type (`quran`) and required citation
(`QS. 98:5`). Same harness, real router/retriever/rerank, read-only store. Run as arm A and arm B;
the fixture row was not modified. This is a separate run because the wording is not a current
fixture row.

**Command.**

```bash
DATABASE_URL="postgres://kajianq:<password>@127.0.0.1:15433/kajianq?options=-c%20default_transaction_read_only%3Don" \
AC3_HEAD=65ff1d6 AC3_BUDGET_MICRO_USD=500000 \
bun --env-file=/home/ahaqqu/Projects/KajianQ/.env \
  research/ac3-ablation/prototype/run.ts --mode=legacy
```

**Result.**

| arm        | source-type recall | citation-address recall | QS. 98:5 | chunks | route                                                                                                                                                       |
| ---------- | ------------------ | ----------------------- | -------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A baseline | 1                  | 1                       | present  | 36     | verbatim only; scope expansion 98:5–98:8 (4), citation lookup 1, neighbours 12                                                                              |
| B router   | 1                  | 1                       | present  | 74     | intent `comparison`; sources `quran, tafsir, hadith`; 4 sub-queries; scope expansions 10 chunks including 98:1–98:4 and 98:6–98:8 (98:5 in the fused block) |

B also recorded one `filter_relaxed` event: the sourceType dimension `quran, tafsir, hadith` was
dropped after the filtered primary search returned 0 hits and the drop was adopted on a 10-hit
retry (`retained: {}`). The required verse was still retrieved (in B's fused block; in A by scope
expansion). I did not diagnose the zero-hit filtered search; it is an observation for the
retrieval workstream, not a recall miss for this question.

**Verdict.** **Confirmed**: on the exact #429 wording and the current code, both arms retrieve
`QS. 98:5` and both score source-type 1 and address 1. The router's retrieval therefore cannot
explain the generator refusal recorded in #429/#431. The current generator was not called, so this
run does not say whether that wording still refuses; it says the evidence was retrieved. Together
with E1's current fixture wording, this closes the retrieval-attribution half.

**Cost.** E3 = **3,188 µUSD** across 5 paid calls (2 embeds, 2 reranks, 1 router), ~30 s. Ledger
total after E3 = 143,784 µUSD of the 500,000 µUSD cap.

## E4 — correction: gs-v0-010 AC3 miss stands; live re-probe verified on a changed route

**Recorded evidence, not a new harness run.** This correction rests on #875 comment
[7788459955](https://github.com/ahaqqu/KajianQ/issues/875#issuecomment-7788459955) (same-text-twice,
fresh caller rank, byte identity, catalog and key provenance), the live QA probe #891 report
(comment [7787728038](https://github.com/ahaqqu/KajianQ/issues/891#issuecomment-7787728038)), the
QA re-probe #891 (comment
[7788546831](https://github.com/ahaqqu/KajianQ/issues/891#issuecomment-7788546831)), the #875
follow-up diagnosis (comment
[7788045552](https://github.com/ahaqqu/KajianQ/issues/875#issuecomment-7788045552)), and the
earlier embedding-only re-probe (comment
[7783444251](https://github.com/ahaqqu/KajianQ/issues/875#issuecomment-7783444251)). It does not
change E1/E2, the arm tables, or `data/results.json`.

**What happened.** The AC3 A/B/C measurement at `65ff1d6` found no quran chunk for `gs-v0-010`
and missed the required `QS. 2:275` in every arm. The live staging QA probe #891 ran the question
through the deployed chat at merge `ee833ba` on 2026-12-16 at 22:19 UTC and confirmed the 22:19
miss at the search stage: no quran chunk in any of the eight `search_hits` top-10 lists
(80 ids), the target id absent from the 47-chunk context and the persisted trace, zero quran
chunks in the final context, and an answer whose 11 citation labels are all kitab/hadith (no
`QS.` label). The target's stored vectors exist; the corpus, the embed/retrieval code and the
embedder catalog are unchanged as far as established.

**The earlier embedding-only probes.** Both used the same paid key as the AC3 run. The earlier
#875 re-probe at 19:43 UTC embedded the four AC3 B sub-queries (84 prompt tokens, 13 µUSD, model
`gemini-embedding-001`, 1536 dimensions, read-only corpus) and found the target at
caller-fallback rank 1. The follow-up probe at 22:30 UTC used the four sub-queries the live #891
run actually used and the pipeline's exact embed options (67 prompt tokens, 11 µUSD, same model,
dimensions, tracks, SQL and filter) and found the target at caller-fallback rank 1.

**Same-text-twice at 22:51 UTC.** Three embed calls for the four live #891 strings (caller single,
live batch, live batch again) returned bit-identical vectors: all 6/6 comparisons were exact,
cosine 1, equal norms. A fresh caller embedding reproduces the target
`9769425c-7700-436d-86cb-09ebb481bd03` at caller-fallback rank 1 (the quran-state top-10), while
the 22:19 live QA's search stage had no Quran chunk. The 22:19 live QA, the 22:30 follow-up and
the 22:51 test use the same paid key (the serving `GOOGLE_EMBEDDING_API_KEY`, the local `.env`
paid key and the corpus key are the same paid value, per the owner and cutover record), the same
four live strings (byte-identical to the trace), the same options (`personalData: true`, no task
type/prefix, 1536 dimensions, direct Google), the same embedder catalog (chain
`google:gemini-embedding-001`, unchanged `65ff1d6`→`ee833ba`), and the same corpus, filters, tracks
and SQL. The only unrecorded input to the search is the vector returned at 22:19. The provider is
deterministic across consecutive calls now (the 22:51 test); the repo records only the model id
`gemini-embedding-001`, not a provider-side version/backend.

**Live re-probe at 22:56 UTC.** A second live chat request at the same deployed head `ee833ba`
(trace `ed691682-6ad8-4114-b625-c73b46e61c2f`) returned HTTP 200 in 34 s; the answer cites
`QS. 2:275` and the target is in the 70-chunk context (15 quran chunks) through the router's new
dalil sub-query at the dalil/model primary rank 3, with a paid reviewer pass and the QA verdict
`verified`. The caller fallback still returns the all-hadith top-10 with the target absent (both
22:19 and 22:56), while local embeddings of the same caller question rank the target 1st
(22:30/22:51); the 22:19 live miss may therefore be route- or provider-dependent, and the
caller-fallback discrepancy remains with #875.

**AC3's evidence level.** The AC3 artifact did not persist per-search top-10 ids; its
context-level no-quran could reflect either a provider output without quran rows or a
rerank/context selection that dropped them. AC3 used the same paid key. The live QA and the
22:30/22:51 comparisons are search-stage; AC3's context-level no-quran is consistent with the
22:19 search-stage miss but is not, by itself, search-stage proof.

**Filter provenance correction.** The #875 follow-up flagged an `EXPERIMENTS.md` B row with
`sourceType:[hadith]`, `grade:[sahih]`, `chainGrade:[sahih]` and two `filter_relaxed` events as
stale for `gs-v0-010`. Read as `gs-v0-010` filter provenance, that row is stale: it is the E0
preflight of `gs-v0-021`, not `gs-v0-010`'s route. The final `data/results.json` for
`gs-v0-010` records A filters `{}`, B `{sourceType:[quran,hadith,kitab]}`, C `{}` and
`filterRelaxations: []` for all three arms. The filters therefore do not explain the AC3
context's no-quran. The old entry is left unchanged.

**Verdict.** The AC3 `gs-v0-010` miss **stands**; the 22:19 live QA confirmed it at the search
stage. The 22:56 live re-probe verified the #891 observable on a changed route; the 22:19 live
miss may be route- or provider-dependent, and the caller-fallback discrepancy remains with #875.
The earlier re-probe's hit was obtained with the same paid key and is **not** evidence of a stale
corpus; the earlier "stale-state if it retrieves" correction remains withdrawn. The provider is
deterministic across consecutive calls now (the 22:51 test); for the 22:19 vs 22:30 comparison, the
key, strings, options, catalog, corpus, filters, tracks and SQL are matched. The residual remains
#875. This entry changes no arm score, table, or attribution.

**Cost.** The 22:51 same-text-twice diagnostic cost **25 µUSD** (3 embed calls; 17+67+67 tokens,
3+11+11 µUSD). The two earlier embedding-only probes cost **13 + 11 = 24 µUSD**, for **49 µUSD**
total probe spend. QA #891 cost **16,861 µUSD** at 22:19 and **16,829 µUSD** at 22:56, for
**33,690 µUSD** cumulative. These are separate from the AC3 A/B/C measurement (140,596 µUSD at the
E2 ledger point; 143,784 µUSD including E3). This record update made no new paid call.

## E5 — correction: gs-v0-010 miss is HNSW at LIMIT 10; provider/route hypothesis withdrawn

**Recorded evidence, not a new harness run.** This correction records the #875 root-cause
investigation (comment
[7790475898](https://github.com/ahaqqu/KajianQ/issues/875#issuecomment-7790475898)) and the
manager's acceptance (comment
[7790502487](https://github.com/ahaqqu/KajianQ/issues/875#issuecomment-7790502487)). The
investigation cites the serving-box vector test (comment
[7790293464](https://github.com/ahaqqu/KajianQ/issues/875#issuecomment-7790293464)) and its local
reference (comment
[7790209559](https://github.com/ahaqqu/KajianQ/issues/875#issuecomment-7790209559)). It was
read-only and made no new embedding calls. It leaves E4's text and the measured tables unchanged,
but supersedes E4's provider/time/route explanation.

**Mechanism.** The live retriever's default is LIMIT 10 (`SEARCH_HITS_TRACE_LIMIT = 10`; serving
binds no override). At that limit PostgreSQL plans the pgvector HNSW index on both tracks with the
default `hnsw.ef_search = 40`; the repo sets no `hnsw.ef_search`. The live caller-primary and
caller-fallback top-10 lists at both 22:19 and 22:56 are exactly the HNSW LIMIT-10 results for the
saved local caller vector under the live B filter. The exact (Seq Scan) nearest hit in the
caller-fallback track is `QS. 2:275` (`9769425c-7700-436d-86cb-09ebb481bd03`), exact fallback rank 1.
The local 22:30/22:51 probes' LIMIT-50/1000 "quran-state" lists were Seq Scan results, so the
earlier live-vs-probe comparison was not apples-to-apples.

**Evidence.** Saved caller vector SHA-256
`84956f1b75da535cc0ca6bff9c9d613ad2fc6d860ce6156f8fce29bd5887b909`; the serving box returned the
same hash with the local paid key. Both 22:19 and 22:56 live traces have `source_routing` filters
`{sourceType:[quran,hadith,kitab]}` with no `filter_relaxed` event, and their `search_hits` events
record `hits: 10` with `rankDense` 1–10. The live lists are identical in both runs:

- caller-primary `#0`: `558353f3, a36b0a95, 80838375, 5c3ecbd6, 09aa148e, 41b6aedc, a035436b, a485478c, b2a7f5db, 04a23f5b`
- caller-fallback `#1`: `9f7c2cd5, af933a5c, 4a8645b2, 09aa148e, 49bcdf38, 41fbb495, a85f0047, f089ebbe, 5ba6737f, 16bbcca3`

The saved vector and B filter produce these plans and lists (same query shape as
`buildSimilarityQuery`):

| query                                                | plan                                              | result                                                                                                                                    |
| ---------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| primary, LIMIT 10                                    | Index Scan `doc_children_embedding_primary_hnsw`  | **matches live `#0` exactly**                                                                                                             |
| primary, LIMIT 10, `enable_indexscan=off`            | Seq Scan exact                                    | differs at ranks 4/6 (`0843e5d5`, `02ec07e3`)                                                                                             |
| primary, LIMIT 50/1000                               | Seq Scan                                          | exact primary list                                                                                                                        |
| fallback, LIMIT 10                                   | Index Scan `doc_children_embedding_fallback_hnsw` | **matches live `#1` exactly** (all hadith)                                                                                                |
| fallback, LIMIT 10, `enable_indexscan=off`; LIMIT 60 | Seq Scan exact                                    | `9769425c` (QS. 2:275) rank 1; `4397d4e6`, `e9e9ab54`, `9f7c2cd5`, `af933a5c`, `4a8645b2`, `09aa148e`, `430d36aa`, `48f52d5e`, `49bcdf38` |
| fallback, LIMIT 10, `hnsw.ef_search=400`             | HNSW                                              | same exact top-10 (quran ranks 1,2,3,8,9)                                                                                                 |

Both tracks have HNSW indexes; the fallback index contains the quran rows. The live store's limit
is the retriever default 10; there is no quran-excluding filter. The exact fallback top-10 has
quran rows at ranks 1,2,3,8,9; the HNSW LIMIT-10 list is all hadith.

**What is ruled out.** Key, embedder resolution, model, filters, track, corpus and the fallback
column are ruled out. The serving box returned the same local vector with the local paid key. The
effective embedder is the catalog's direct `google:gemini-embedding-001` (no `model_role_assignments`,
no OpenRouter embedder row), both traces record the direct model id, and the route filter is
quran+hadith+kitab with no relaxation. The fallback column has all 6,236 quran rows (kitab has no
fallback vectors), and `hnsw.ef_search=400` returns them at LIMIT 10. The E4 provider/time/route
hypothesis is withdrawn; the serving-key fingerprint is no longer needed.

**AC3 impact and caveat.** The AC3 `gs-v0-010` miss stands. The AC3 artifact did not persist
per-search top-10 ids, so the evidence supports only that the AC3 numbers were measured on the
LIMIT-10 HNSW path (the AC3 run used the live retriever's limit) and that its context-level
no-quran is consistent with, not proof of, that mechanism; E4's rerank/context-drop possibility is
not ruled out. A future re-measure should use the fixed search; no paid AC3 re-run is made now.
The 22:19 overall live-answer miss may still involve other searches/rerank/route effects; this
investigation fully explains the caller-fallback top-10 list and the LIMIT-10 path, not every layer
of the live answer.

**Verdict.** The caller-fallback miss is an approximate-nearest-neighbour/query-plan effect at
LIMIT 10, not an embedding/provider/key/filter issue. The E4 provider/time/route explanation is
withdrawn. The AC3 `gs-v0-010` miss stands on the LIMIT-10 HNSW path; a future re-measure should use
the fixed search. #875 remains the ticket. This entry changes no measured score or table.

**Cost.** No new paid call by this root-cause investigation. Recorded probe spend is **77 µUSD**
(49 µUSD in E4 plus 14 µUSD for the local reference plus 14 µUSD for the two serving-box test
calls made after that local reference: 17+67 tokens = 3+11 µUSD), separate from QA #891 and the AC3
measurement.
