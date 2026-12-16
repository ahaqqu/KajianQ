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
