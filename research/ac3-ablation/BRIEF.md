# BRIEF — AC3: does the router's retrieval hold or improve recall over the single-query baseline?

Research branch `research/ac3-ablation`, worktree `.worktrees/research-ac3-ablation`, based on
`origin/main` at `65ff1d6` (code under test unchanged since `874a74d`; the only move on `main`
between the record read and the worktree was the prompt-echo research merge). Owner-run AC3 is
the measurement owed since #429; this run is read-only against the staging corpus, spends a
capped provider budget, and ships no production code, gate, contract, ADR or SPECS edit.

**Correction before the first paid experiment (disclosed).** The dispatch says "all 20 v0
questions"; the fixture at `65ff1d6` carries **21** questions (`gs-v0-001`–`006`, `008`–`022`; no
`007`), which the record's later full runs also call the 21-row Golden Set. I wrote "20" in the
original text of this line and in §5; it is corrected here before any paid call, and the run
measures all 21 fixture rows. The pre-registered predictions and kill condition are unchanged.

## 0. The record, checked first (reported + recorded)

I read QA #429 (the AC3 paragraph and verdict), #431 (and its later comments), #516, #376,
#539, #647/#648 references, ADR-0051, ADR-0042, SPECS §3.3 (the metric definitions at line 150),
`docs/SUCCESS_FACTORS_AND_METRICS.md` Phase 3, `packages/eval/src/{harness,harness-score,scorers,citation-address}.ts`,
`packages/eval/scripts/{eval-run,staging-harness,citation-grammar}.mjs`, the Golden Set v0 fixture,
`chat-router.ts`, `chat-router-routing.ts`, `chat-router-decompose.ts`, `chat-source-routing.ts`,
`chat-retriever.ts`, `chat-retrieval-stages.ts`, `chat-caller-priority.ts`, and the rag-core runner
and rerank decorator. I searched all research branches and tickets for "AC3", "ablation" and
"single-query" (`git branch -a`, `gh issue list --search`).

**Partly settled, and the open part is small.** Settled: the single-query baseline was never a
shipped state (ADR-0051 rejected an ablation switch; #429 says AC3 is owner-run and "the instrument
is a before/after `bun run eval:run` on one deployment"). The #516 ablation that looked like AC3
was generator attribution on `gs-v0-018` and returned `unattributed`; it measured no baseline arm.
Recorded full-set deployed draws at recent heads report source-type recall 1.000 and
citation-address recall 0.952–1.000 **under the router**, with run-to-run route sampling named as
the dominant variance; no run anywhere carries a single-query arm. #539 (the sampled category
deciding whether hadith is searched) is closed and the current `CATEGORY_SOURCES` gives the
scriptural areas a shared `quran, tafsir, hadith` breadth. #431's own latest recorded evidence at
`9c57893` is that `QS. 98:5` was **in the generated context** and the generator refused; its
question wording has since been re-curated (the current fixture asks "Apa makna ikhlas berdasarkan
QS. 98:5?", not the #429 wording). **Open:** nobody has run the pre-router retrieval path against
the same corpus and scored both arms with the eval harness's own metric definitions. That is this
run, labelled `measured` below.

## 1. Claim under test (falsifiable)

On the current Golden Set v0 fixture (21 questions at `65ff1d6`), with the production router model,
embedder, retrieval rerank and staging corpus held constant, **the router arm's mean source-type
recall and mean citation-address recall are each at least the single-query baseline's**. The
baseline is the pre-router retrieval path: one retrieval query carrying the verbatim question, no
decomposition and no router-derived filters, through the same retriever stage.

**Kill condition, stated before measuring:** the router arm's mean source-type recall and/or mean
citation-address recall is **lower** than the baseline's. A lower mean refutes the claim; the
questions that drove it are named. Per-question regressions are reported and, if the means hold,
the finding is written as "held in the mean, not per question", never hidden in the mean. A
per-question loss that drives a mean below the baseline is the kill.

A second, non-required question is pre-registered: does the router arm's retrieval explain #431's
`gs-v0-014` refusal? The claim is that it does **not** — the required verse is retrieved in both
arms — and the observed outcome is compared with the #429 trace.

## 2. Arms and instrument (fixed before the run)

- **Arm A — single-query baseline.** One retrieval query = the verbatim question; no router call,
  no decomposition, no router-derived filters. Retriever stage and every deterministic retrieval
  arm (scope expansion, citation-label lookup, neighbour expansion, caller priority, rerank) run
  unchanged.
- **Arm B — router (current).** The real `createKajianQRouter` (production cheap-tier provider and
  prompt, one cheap-tier call per question) feeds the real retriever exactly as the deployed
  pipeline does: its repaired sub-queries and its source-routing filters.
- **Arm C — optional.** Arm B's sub-queries with no router filters, to separate filter effect from
  decomposition. Built only if A/B differs or budget allows; not required for the claim.
- **Instrument.** In-process harness (`research/ac3-ablation/prototype/`) driving the real
  `runPipeline` with the real router/retriever stage composition and the same retriever knobs as
  `apps/api/src/lib/chat-wiring-build.ts`; generator and reviewer providers are stubs that make no
  provider call. Scoring calls the eval package's own `sourceTypeRecall` and
  `citationAddressRecall` (from `@app/eval`), with the same `CITATION_GRAMMAR`, chunk-metadata
  `sourceTypeOf`/`citationOf` join, and fixture `citationAlternatives`, over the trace's
  `retrieval` event's chunks. No production code is modified; no API call and no write to the
  store is made.
- **Store.** Staging via the documented tunnel (`docs/VPS-OPERATIONS.md` §2.8), own login, port
  15433, `kajianq` role, `default_transaction_read_only=on`. Read tables: `doc_children` (chunk
  metadata and vectors through the adapter's own reads), `model_role_assignments` (confirming the
  serving assignment is empty, so catalog defaults apply), and `schema_migrations` if needed.
  Never: `chat_messages`, `feedback`, `answer_traces` of other subjects, `users`, auth rows, or
  any write. If the store/retriever tries to write, stop and report.
- **Provider configuration.** The deployment's effective role assignment (read-only confirmation)
  over the checked-in `models.json`: router `glm-5.3-flash` (cheap head), embedder
  `gemini-embedding-001`, decision rerank `clef:27b`, all on the keys in the main checkout's `.env`.
  The generation/reviewer keys are not used by the measurement.

## 3. Predictions, written before the first run

1. **Source-type recall:** both arms 1.000 in the mean. Arm A is unfiltered and reaches every
   expected source type; Arm B's current category/role union covers every expected source type on
   this fixture. I predict no source-type difference. The one mechanism that could produce
   B < A is a sampled category that selects only `hadith` for a question expecting `quran` too —
   the candidates to watch are `gs-v0-010` and `gs-v0-015` (both expect `quran,hadith`), and
   `gs-v0-014` / `gs-v0-018` for a single-source expectation.
2. **Citation-address recall:** Arm B ≥ Arm A. I predict Arm A ≈ 0.90 (range 0.85–0.95) and
   Arm B ≈ 1.00 (range 0.95–1.00). Rationale: the deterministic arms run on the verbatim question
   in both arms, so A shares much of B's recall; B adds the model paraphrases and filters that
   the deployed draws have recently carried to full address recall.
3. **Per-question:** I predict **no** question where B < A on either dimension. If one appears,
   the likely driver is a router-derived filter (source type or grade) excluding a row the
   unfiltered baseline retrieves; I will name the question and the filter before explaining it.
4. **#431:** on the current `gs-v0-014` wording, `QS. 98:5` is retrieved in **both** arms (the
   surah-scope expansion is triggered by the verbatim question and runs in both), so the router's
   retrieval does **not** explain the refusal. The #429/#431 refusal is generator-side. If the
   current wording passes or is answered, that is consistent with the recorded reword and does not
   change the retrieval attribution for the old #429 trace.
5. **No generator/reviewer calls.** If one is needed to attribute a single question it will be
   counted in the ledger and called out; the claim is retrieval-only.

## 4. Decision this unblocks

- **AC3 record** in SPECS §3.3 / the owner's #14 closure: whether the router's retrieval is
  recorded as held/improved, refuted, or only mean-held with named per-question losses.
- **#431 attribution:** whether the `gs-v0-014` refusal is a retrieval miss (then the router's
  retrieval explains it) or a generator-side over-refusal on evidence that was present (then the
  AC3 retrieval half is not its cause and #431 stays a generator/curation question).

## 5. Budget and stop rule

- Wall clock: ~90 minutes; at most two harness runs. Spend cap **$0.50**; every paid call
  (model, purpose, tokens, latency, computed cost) is written to `data/paid-ledger.jsonl`; the
  ledger's total is checked after each question and the run stops before exceeding the cap.
- Expected paid calls: 21 router calls (B) + one batched embedding call per arm per question (A
  and B) + one rerank call per retrieval with ≥2 fused candidates per arm. Embedding/rerank spend
  is estimated from the checked-in prices before the run; the first question's recorded cost sets
  the per-question envelope, and the run stops if the projection exceeds $0.50.
- Stop when the claim is settled (kill observed or both means held), the cap is reached, or the
  answer stops changing the decision. The remaining budget is not a target. Arm C and any legacy
  #429 wording diagnostic are optional and run only if the claim is not already settled cheaply.

## 6. Deliverable

`RESULTS.md` — a decision brief with numbered decisions (AC3 record; #431 attribution), every
number tied to experiment IDs in `EXPERIMENTS.md`, limits and fidelity notes, and a recommendation
for the manager. `EXPERIMENTS.md` — append-only log with stable `E<n>` IDs, prediction, setup,
command, result, verdict and cost. `prototype/` — the re-runnable harness, one command per
experiment. `data/` — per-question arm results, chunk-id/label joins needed to re-derive the
metrics, and the paid-call ledger. No production code, gates, contracts, skills, ADRs or SPECS
edits; the branch is pushed, no PR.
