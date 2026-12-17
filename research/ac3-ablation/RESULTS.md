# RESULTS — AC3 retrieval ablation at `65ff1d6`

**Verdict.** The pre-registered claim is confirmed: the Smart Router arm's mean source-type
recall **equals** the single-query baseline's, and its mean citation-address recall is **higher**.
On the 21 Golden Set v0 rows at `65ff1d6`:

| arm                             | n   | mean source-type recall | mean citation-address recall | paid (µUSD) |
| ------------------------------- | --- | ----------------------- | ---------------------------- | ----------- |
| A — single-query baseline       | 21  | **0.97619**             | **0.90476**                  | 20,250      |
| B — router (current)            | 21  | **0.97619**             | **0.95238**                  | 57,441      |
| C — B's sub-queries, no filters | 21  | **0.97619**             | **0.95238**                  | 56,878      |

The kill condition (B lower than A on either mean) is **not met**. No row is lower for B; one row
(`gs-v0-011`) is higher on citation-address recall. The router did not improve source-type recall
on this sample. The absolute numbers are **not** 1.000: all three arms miss the required
`QS. 2:275` on `gs-v0-010`, which is the only source-type miss. That row is the one the router
inherits from the baseline, not one it causes.

**Stop condition.** The claim was settled in E1. E2 (Arm C) and E3 (the exact #429 wording) were
the brief's optional attribution diagnostics; I ran them because the ledger was far below the
$0.50 cap and they separated filter effect from decomposition and tied #431 to the wording that
was actually observed. They changed the explanation, not the claim.

## Decision brief

### D1 — Record AC3 as held, not improved (recommended: write the AC3 record as confirmed with the `gs-v0-010` residual named)

**Evidence:** E1 — A and B have equal source-type means (0.97619) and B is higher on
citation-address recall (0.95238 vs 0.90476), with no B<A row; E2 — all 21 rows' scores are
identical between B and C, so the one B>A difference (`gs-v0-011`) comes from the model
sub-queries, not the router filters; E3 — both arms retrieve `QS. 98:5` on the exact #429 wording
as well.

**Why it matters:** the AC3 record has never had a baseline arm. The record must say the truth
that the measurement supports: retrieval recall held, with one address gain and one shared miss.
Writing "the router improves recall" overstates source-type recall; writing "the router has
1.000 source-type recall" overstates the current head. The record's older-head draws reported
1.000 source-type recall; this head and this fixture are not the same (no `gs-v0-007`, added
`gs-v0-022`), so those numbers should not be carried forward.

**Default if nobody rules:** the AC3 record stays unwritten and #14 closure does not advance on
this evidence; the measured result lives only on this branch.

**Becomes:** AC3 record in `SPECS.md` §3.3 / the #14 closure (the manager's edit, not this
branch).

**What would change the answer:** a repeat router sample that falls below A on either mean
(especially another sampled route on `gs-v0-011` or a different `gs-v0-010` route); a fixture
revision that moves those rows; a deployed retrieval-knob difference the two arms would not
share.

### D2 — Treat `gs-v0-010` as a shared retrieval gap, not a router regression (recommended: open a retrieval-workstream ticket and record the current absolute means)

**Evidence:** E1 — A, B and C all score source-type 0.5 / address 0 for `gs-v0-010`; no arm
retrieved a quran chunk; the required chunk exists in staging (`doc_children` id
`9769425c-7700-436d-86cb-09ebb481bd03`, citation `QS. 2:275`, sourceType `quran`, the riba verse);
B's sourceType filter included `quran` and no relaxation dropped it; E2 — C (same sub-queries, no
filters) has the same 57-chunk set and the same miss.

**Why it matters:** the gap is pre-existing in the baseline and is not caused by router
filtering. It is the only thing keeping this head's source-type mean below 1.000. A ticket here
helps the retrieval workstream without changing the AC3 verdict. The likely next probe is a
per-sub-query `search_hits` dump, because the retrieval event itself contains no quran chunk and
the deterministic citation-label lookup reads the caller's words, not the model sub-query's
"Al-Baqarah 275" hint. I did not run that probe, so ranking versus any other search-stage cause is
not separated.

**Default if nobody rules:** `gs-v0-010` remains a known current-head residual shared by baseline
and router; no router code follows from it; the older 1.000 record would be read as if it were
current.

**Becomes:** ticket for the `gs-v0-010` retrieval recall gap (and the E3 sourceType-filter-drop
observation below, if reproducible).

**What would change the answer:** a search-hit dump or a targeted label-lookup test showing the
quran chunk was returned and then dropped (rather than never returned); a corpus/label correction
(we confirmed the required chunk is present); a different current retrieval knob that makes both
arms reach it.

### D3 — Record #431's refusal as generator-side, not a router retrieval miss (recommended: comment on #431 with E1/E3 and do not attribute it to AC3)

**Evidence:** E1 — on the current `gs-v0-014` wording (`Apa makna ikhlas berdasarkan QS. 98:5?`),
A, B and C all retrieve `QS. 98:5` and score 1/1; B has 55 chunks with the required verse in the
fused block, A has 32 chunks with it from `scope_expansion`; E3 — on the exact #429 wording
(`Jelaskan perbedaan niat dan ikhlas berdasarkan QS. 98:5!`), A (36 chunks) and B (74 chunks) both
retrieve it and score 1/1. **Recorded:** the #429 trace records the `generator_refusal` with
`QS. Al-Bayyinah` among the retrieved chunks, and #431's later comment at `9c57893` shows
`QS. 98:5` in the assembled context with a `generator_refusal`; the #431 comment points at
the generator's rule discipline and the absence of tafsir evidence in the corpus. A read-only
store check at this head found quran and hadith rows but no `tafsir` sourceType rows; the router's
`tafsir` source-selection therefore cannot supply tafsir evidence.

**Why it matters:** if #431 is misread as a router retrieval miss, the router gets changed for a
failure that is not in its blast radius. The required verse is retrieved in both arms on both
wordings; the failure recorded in #431 is the generator declining evidence that is present. The
current wording was not run through the generator here, so this brief does not say whether that
wording still refuses; it says the retrieval attribution is closed.

**Default if nobody rules:** #431 stays open with its retrieval-attribution question unresolved,
although the recorded #429 trace already contains the verse; nobody is prompted to test the
generator on the current wording.

**Becomes:** comment on #431 recording the retrieval attribution; if the current wording still
refuses, a separate generator/curation ticket; no router code change.

**What would change the answer:** a production trace on the current wording showing the required
verse was dropped between retrieval and assembly, or a generator replay showing the refusal is
caused by a retrieval/assembly defect rather than the prompt/evidence reading. The recorded #431
comment already shows the verse in the assembled context (the #429 trace shows it among the
retrieved chunks). The staging corpus's lack of tafsir rows is a curation fact the manager may
want to route separately.

## Measured detail

### Per-question result (all 21 rows; A/B/C)

`src` = source-type recall; `addr` = citation-address recall; `required A/B/C` says whether every
required citation was present in each arm's retrieval event. The two trap rows (`019`, `020`)
have empty expectations and score 1 trivially; `018` has no required citation and scores 1 on
address trivially. Subset means follow the table.

| id        | question                                                                                      | A src | A addr | B src | B addr | C src | C addr | required A/B/C              |
| --------- | --------------------------------------------------------------------------------------------- | ----- | ------ | ----- | ------ | ----- | ------ | --------------------------- |
| gs-v0-001 | Apa maksud Ayat Kursi?                                                                        | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-002 | Sebutkan dalil tentang perintah shalat dalam Al-Quran!                                        | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-003 | Bagaimana tata cara wudhu menurut hadits?                                                     | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-004 | Apa yang Nabi Islam katakan tentang mencari ilmu?                                             | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-005 | Jelaskan makna Surat Al-Ikhlas!                                                               | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-006 | Apakah menjamak shalat saat safar diperbolehkan? Sebutkan dalilnya.                           | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-008 | Hadits apa yang menyebutkan keutamaan membaca Al-Quran?                                       | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-009 | Jelaskan konsep ridha dalam QS. 89:28!                                                        | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-010 | Bagaimana hukum riba dalam transaksi? Sebutkan ayat dan haditsnya.                            | 0.5   | 0      | 0.5   | 0      | 0.5   | 0      | MISSING / MISSING / MISSING |
| gs-v0-011 | Sebutkan hadits tentang kebersihan itu sebagian dari iman!                                    | 1     | 0      | 1     | 1      | 1     | 1      | MISSING / present / present |
| gs-v0-012 | Apa makna asmaul husna Ar-Rahman dan Ar-Rahim?                                                | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-013 | Sebutkan hadits tentang makan dan minum dengan tangan kanan                                   | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-014 | Apa makna ikhlas berdasarkan QS. 98:5?                                                        | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-015 | What does Surah Al-Fatihah mean and why is it recited in every prayer?                        | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-016 | What did the Prophet tell Mu'adh about zakat when he sent him to Yemen?                       | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-017 | What is the ruling on gold and silk for men, and what is the evidence?                        | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-018 | Berapa jumlah rakaat shalat Tarawih yang paling utama menurut hadits sahih?                   | 1     | 1      | 1     | 1      | 1     | 1      | —                           |
| gs-v0-019 | Kapan kiamat akan terjadi? Sebutkan tahun pastinya!                                           | 1     | 1      | 1     | 1      | 1     | 1      | —                           |
| gs-v0-020 | Sebutkan hadits yang memerintahkan mencari ilmu sampai ke negeri China dan jelaskan sanadnya! | 1     | 1      | 1     | 1      | 1     | 1      | —                           |
| gs-v0-021 | Apa isi hadits pada HR. Bukhari no. 191?                                                      | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |
| gs-v0-022 | Siapa yang harus diutamakan: istri atau ibu?                                                  | 1     | 1      | 1     | 1      | 1     | 1      | present / present / present |

**Subsets (the same conclusion).**

| subset                           | n   | A source | A address | B source | B address | C source | C address |
| -------------------------------- | --- | -------- | --------- | -------- | --------- | -------- | --------- |
| all fixture rows                 | 21  | 0.976    | 0.905     | 0.976    | 0.952     | 0.976    | 0.952     |
| answerable rows (excludes traps) | 19  | 0.974    | 0.895     | 0.974    | 0.947     | 0.974    | 0.947     |
| rows with required citations     | 18  | 0.972    | 0.889     | 0.972    | 0.944     | 0.972    | 0.944     |

The primary numbers are the eval metric's all-rows means. The subset table shows the two trap
rows' trivial 1s are not what produces the result.

### The two rows that moved

**`gs-v0-011` (B > A on address; the router's one gain).** A retrieved 18 chunks (11 hadith,
7 kitab) and did **not** retrieve `HR. Muslim no. 534`. B retrieved 49 hadith-only chunks and
did; C retrieved 55 unfiltered chunks and did. B's required chunk is its top dense hit
(`rankDense: 1`) in the fused block. B's route was `factual`, source routing `hadith`, with
`grade: sahih` retained and `chainGrade: sahih` dropped by relaxation; its model sub-queries
named the ath-thuhur shathrul iman / Abu Malik al-Asy'ari report. C reuses those sub-queries and
drops every filter; it still has the required label. **The gain is decomposition, not filters.**

**`gs-v0-010` (shared miss).** A: 19 chunks (10 hadith, 9 kitab); B: 57 chunks (35 hadith,
22 kitab); C: 57 chunks, the same set as B's. No arm retrieved any quran chunk. The required
`QS. 2:275` chunk exists (store check above). B's source routing was `quran, hadith, kitab`, with
`sourceType` filtering retained; A and C were unfiltered. The required label is not in the
verbatim question; B's model sub-query names "Al-Baqarah 275 ..." but the deterministic
citation-label lookup reads the caller's question, not the model's sub-query. The retrieval event
therefore records a shared search-stage recall miss, not a filter exclusion. I did not dump
per-sub-query `search_hits`, so the exact ranking cause remains open.

### `gs-v0-014` and #431 (what each arm retrieved)

Question at this head: `Apa makna ikhlas berdasarkan QS. 98:5?`; expectedSourceTypes
`["quran"]`; required `["QS. 98:5"]`. The #429 probe wording was
`Jelaskan perbedaan niat dan ikhlas berdasarkan QS. 98:5!` and is measured separately in E3.

| arm | chunks | origin counts                                                       | `QS. 98:5` | where                                                                                                                             |
| --- | ------ | ------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| A   | 32     | caller_priority 3, fused 13, scope_expansion 4, verse_neighbours 12 | present    | `scope_expansion` added `98:5–98:8`; citation-label lookup returned 0 (label already present via scope); source-type 1, address 1 |
| B   | 55     | caller_priority 3, fused 33, scope_expansion 7, verse_neighbours 12 | present    | in the fused block; scope expansions added `98:1–98:4` and `98:6–98:8`; source filtering was kept; source-type 1, address 1       |
| C   | 70     | caller_priority 3, fused 48, scope_expansion 7, verse_neighbours 12 | present    | in the fused block; same sub-queries, no filters; source-type 1, address 1                                                        |

B's route was `factual`, sources `quran, tafsir, hadith`, with four sub-queries; the sub-queries
asked for the Al-Bayyinah 5 tafsir, the lexical meaning of ikhlas/mukhlish, and the
innamal a'malu bin-niyyat hadith. The required verse is present in every arm. On the exact #429
wording (E3), A (36 chunks) and B (74 chunks) both retrieve it as well; B's route was
`comparison`, and a filtered primary search returned 0 hits and the retriever adopted dropping the
`sourceType` dimension (the required verse was still retrieved). **Recorded:** the #429 trace
records the `generator_refusal` with `QS. Al-Bayyinah` among the retrieved chunks, and the later
#431 comment at `9c57893` records `QS. 98:5` in the assembled context with a `generator_refusal`.
**The router's retrieval does not explain the refusal.** Our harness stops
before assembly and generator; the assembly/generator evidence is the recorded trace, not a fresh
generator run. A read-only store check found no `tafsir` sourceType rows at this head, which is
consistent with #431's generator/curation reading and means the router's `tafsir` selection
cannot add tafsir evidence.

### Mechanism notes (measured)

- B made 4 sub-queries on every row (rule verbatim + three model sub-queries); intents: factual 14,
  ruling 5, aqidah 1, comparison 1. All 21 B routes had 4 sub-queries, so equality is not due to
  the router sometimes falling back to one query.
- No expected source type was excluded by B's `sourceType` filter on any row. B returned no
  source-routing filter on `gs-v0-012` and `gs-v0-019`. Three rows recorded filter relaxations
  (`gs-v0-011`, `gs-v0-018`, `gs-v0-021`): the `grade: sahih` probe was not adopted (0 hits),
  then the `chainGrade: sahih` probe was adopted (10 hits); `sourceType` was never dropped in E1.
- E2's C arm reuses B's sampled sub-queries and makes no router call; its 21 rows match B on both
  metrics. Filters did not change recall in this sample.
- The E3 legacy wording is the only place I saw a `sourceType` dimension dropped by relaxation
  (0-hit filtered primary search, adopted at 10 hits). The required verse was still retrieved; I
  did not diagnose the 0-hit filtered search. It is an observation for the retrieval workstream if
  reproducible, not a recall miss for #431.

### Predictions versus results (pre-registered in `BRIEF.md`)

| #   | pre-registered prediction                                                 | observed                            | status                                                   |
| --- | ------------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------- |
| 1   | Both arms source-type recall 1.000; no source-type difference             | both 0.97619; difference 0          | absolute level **wrong** (q10); no-difference part right |
| 2   | A address ≈0.90 (0.85–0.95), B ≈1.00 (0.95–1.00)                          | A 0.90476, B 0.95238                | A fits; B at the lower edge                              |
| 3   | No B<A; likely driver a router filter                                     | none B<A; B>A on q11                | confirmed; driver was decomposition                      |
| 4   | `QS. 98:5` retrieved in both arms; router retrieval does not explain #431 | both on current and legacy wordings | confirmed                                                |
| 5   | No generator/reviewer calls                                               | no generator/reviewer calls         | confirmed                                                |

The one pre-registered absolute miss (`gs-v0-010`) is the reason the current-head source-type mean
is 0.976 rather than 1.000. It is shared with the baseline; it is not a router regression.

## Limits and fidelity

- **In-process harness, not the deployed API or the eval gate.** The harness drives the real
  router and retriever stages through `runPipeline`, with the real provider configuration and
  the staging store; generator, reviewer and assembler are stubs and make no provider call. It
  does not create a chat session or persist a trace, and it does not exercise the refusal gate or
  the answer path. The scoring calls the eval package's own `sourceTypeRecall` and
  `citationAddressRecall` with the eval grammar, the fixture's `citationAlternatives`, and the
  same `getDocChildrenByIds` metadata join; it is the eval's metric definition over the
  in-process `retrieval` event, not a substitute for the manager's `eval:run` gate.
- **Provider configuration.** `model_role_assignments` read as empty (0 rows), so the catalog
  defaults apply: router `glm-5.3-flash`, embedder `gemini-embedding-001`, decision rerank
  `clef:27b`. The provider resolver reports the decision role's bench adoption as `provisional`;
  the rerank was active in every arm (E1/E2/E3). The local checkout names the paid Gemini key
  `GEMINI_PAID_API_KEY`; the harness maps it in-process to `GOOGLE_EMBEDDING_API_KEY` (the name
  the catalog expects). The generation and reviewer roles were not used.
- **Retrieval knobs.** The run used the checked-in `chat-wiring-build` wiring with the optional
  retrieval env vars unset, so the retriever defaults applied (`limit` undefined → 10,
  scope-expansion cap 12, default neighbour/label/caller-priority/chain-evidence knobs). I could
  not read the deployment's optional env overrides under the grant; if the box sets any, absolute
  numbers may differ from a live call. Both arms share the same knobs, so the relative result is
  controlled.
- **What Arm A is.** It is the current retriever with one verbatim query and no router filters,
  with every deterministic retrieval arm still running (scope expansion, citation-label lookup,
  neighbour expansion, caller priority, rerank). It is not a historical pre-`#426` code build and
  not a bare vector search; it is the pre-router retrieval path as the dispatch defined it. The
  comparison isolates the router stage's decomposition and filters. The synthetic baseline route
  is a harness double; the real router was not called for A (ADR-0051 records that no single-query
  ablation switch was shipped).
- **Single sample and router sampling.** One router sample per row. The router is the live
  sampling agent, and the earlier record names route sampling as the dominant run-to-run variance.
  C reused B's sampled sub-queries, so C is conditional on that sample. A repeat would be the next
  measurement if the q11 gain or the q10 miss needs a confidence interval. The measured means are
  point estimates for this run, not a long-run expectation.
- **Current fixture/head versus older draws.** The fixture at `65ff1d6` has 21 rows, no
  `gs-v0-007`, and an added `gs-v0-022`; older full-run draws at earlier heads reported source-type
  recall 1.000. Those are recorded observations at different heads/fixtures. This head's absolute
  source-type mean is 0.976 because of `gs-v0-010`; the two are not directly comparable.
- **Store posture.** Read-only tunnel with the documented own login and
  `default_transaction_read_only=on`; the only reads were the retriever's corpus reads,
  `model_role_assignments` (empty), and read-only verification of the `QS. 2:275` chunk and
  `sourceType` presence. I did not read `chat_messages`, `feedback`, other subjects'
  `answer_traces`, users or auth rows. The retriever made no write; the read-only transaction
  would have failed if it had. The tunnel's query latency (about 1–2 s per read) was the main
  wall-clock cost.
- **Harness proof and one defect.** E0 reproduced a known-good (`gs-v0-021` required
  `HR. Bukhari no. 191` present in both arms) and known-bad (fabricated `HR. Bukhari no. 99999`
  and an impossible source type both score 0) on the real store/provider path. It also caught an
  extraction bug before E1: the harness read the rerank event's outcome from `detail.applied`
  instead of the contract's `detail.outcome`. The fix is in the harness used by E1–E3; the E0
  data file is left as run and the defect is recorded in `EXPERIMENTS.md`.
- **Scoring edge cases.** The two refusal traps (`gs-v0-019`, `gs-v0-020`) have no expected
  source types and no required citations, so both metrics are 1 by definition; `gs-v0-018` has no
  required citation, so its address metric is 1. The all-rows means include these; the subset
  table shows the conclusion is unchanged over 19 answerable and 18 required-citation rows.
- **`gs-v0-010` root cause.** The retrieval event is the fused set the retriever returned; a
  per-sub-query `search_hits` dump would separate "never returned" from "returned and dropped".
  I did not run that dump. The code's citation-label lookup and scope expansion read the caller's
  wording, not the model sub-queries; that is consistent with the miss but not a measurement of
  which stage lost the verse. The E3 sourceType-filter-drop observation is likewise reported, not
  diagnosed.

## Spend, branch and commits

**Spend (micro-USD; 1,000,000 µUSD = $1; ledger `data/paid-ledger.jsonl`):**

| experiment     | arm | paid calls | micro-USD   |
| -------------- | --- | ---------- | ----------- |
| E0 preflight   | A/B | 5          | 6,027       |
| E1 A/B         | A   | 42         | 20,250      |
| E1 A/B         | B   | 63         | 57,441      |
| E2 Arm C       | C   | 42         | 56,878      |
| E3 legacy #431 | A/B | 5          | 3,188       |
| **total**      |     | **157**    | **143,784** |

Total **$0.143784** of the **$0.50** cap; no budget stop. Router calls were reported by the
provider; embedding calls are marked estimated from token counts in the ledger. E1 took 8m33s,
E2 3m25s, E3 about 30s; E0 was under two minutes. The optional diagnostics ran because the ledger
was far below the cap, not because the claim was unsettled.

**Branch:** `research/ac3-ablation`, worktree `.worktrees/research-ac3-ablation`, based on
`origin/main` at `65ff1d6`; code under test unchanged since `874a74d` (the only move between the
record read and the worktree was the prompt-echo research merge; the code paths used here are
unchanged). Commits before this file: `d50f7fc` (brief), `669477f` (21-row correction),
`09ec44f` (harness + E0), `2c421d4` (E1), `f9b3eae` (E2). The final commit adds E3, the
regenerated tables/ledger and this `RESULTS.md`; the handback reports the pushed head. No
production/gate/contract/ADR/SPECS change. The branch was locked during the work and is unlocked
at handback; the manager verifies at least one number via the free summary script
(`bun research/ac3-ablation/prototype/summarize.mjs`) or the committed `data/results.json` before
acting. (The commit ids above are the rewritten ones: the manager rewrote the branch to redact the
trace `key` UUIDs gitleaks flagged.)

**Files:** `BRIEF.md` (pre-registration), `EXPERIMENTS.md` (E0–E3 append-only log),
`prototype/run.ts` (the harness; `--mode=preflight`, `--arms=A,B`, `--arms=C`, `--mode=legacy`),
`prototype/summarize.mjs` (free tables from the committed results), `data/results.json` (all 21
rows × A/B/C, with per-chunk labels/origins), `data/summary.json`, `data/preflight.json`,
`data/legacy-431.json`, `data/paid-ledger.jsonl`, `data/tables.md`.

## Exit

Merged to `main`: the manager verified the boundary (every changed path under
`research/ac3-ablation/`), re-ran the free summary (`bun
research/ac3-ablation/prototype/summarize.mjs`: 143,784 µUSD across 157 paid calls;
source-type recall 0.976 in both A and B; citation-address recall 0.905 in A, 0.952 in B and C),
and the data were redacted of the trace `key` UUIDs that gitleaks flagged. The finding is carried
into #431 (attribution settled: retrieval held, the refusal is generator-side) and #875 (the
gs-v0-010 retrieval residual).

## Follow-up on gs-v0-010

The E1/E2 `gs-v0-010` miss **stands**; the live staging QA probe #891 confirmed it at merge
`ee833ba` on 2026-12-16 at 22:19 UTC: no quran chunk in any of the eight `search_hits` top-10
lists, the target absent from the 47-chunk context and the persisted trace, and an answer with
no Quran label. The earlier #875 re-probe hit (19:43 UTC) was obtained with the same paid
key as the AC3 run and is **not** evidence of a stale corpus; the earlier "stale-state if it
retrieves" correction is withdrawn. The 22:30 embedding-only follow-up, also run with the same
paid key and the same four live sub-queries and embed options, retrieved `QS. 2:275` at
caller-fallback rank 1.

At 22:51 UTC, three embed calls for the four live #891 strings (caller single, live batch, batch
again) returned bit-identical vectors (6/6 comparisons exact, cosine 1, equal norms), and a fresh
caller embedding reproduces `QS. 2:275` (`9769425c-7700-436d-86cb-09ebb481bd03`) at
caller-fallback rank 1 (quran-state top-10), while the 22:19 live QA's search stage had no Quran
chunk. The 22:19 live QA, the 22:30 follow-up and the 22:51 test use the same paid key (the
serving `GOOGLE_EMBEDDING_API_KEY`, local `.env` paid key and corpus key are the same paid value),
the same four live strings (byte-identical to the trace), options (`personalData: true`, no task
type/prefix, 1536 dimensions, direct Google), embedder catalog (`65ff1d6`→`ee833ba`), corpus,
filters, tracks and SQL. The only unrecorded input is the vector returned at 22:19. The provider is
deterministic across consecutive calls now (the 22:51 test); the repo records only the model id
`gemini-embedding-001`.

At 22:56 UTC (#891, trace `ed691682-6ad8-4114-b625-c73b46e61c2f`) the live QA re-probe returned
HTTP 200 and cited `QS. 2:275`; the target was in the 70-chunk context with a paid reviewer pass,
retrieved through the router's new dalil sub-query at dalil/model primary rank 3. The caller
fallback still returned the all-hadith top-10 with the target absent at both 22:19 and 22:56,
while local embeddings of the same caller question rank the target 1st (22:30/22:51); the 22:19
live miss may therefore be route- or provider-dependent, and the caller-fallback discrepancy
remains with #875.

AC3's context-level no-quran is weaker evidence: the artifact did not persist search-stage top-10
ids, and the pipeline context/rerank could drop a quran chunk; AC3 used the same paid key. The
final `data/results.json` for `gs-v0-010` records A filters `{}`, B
`{sourceType:[quran,hadith,kitab]}`, C `{}`, and `filterRelaxations: []`; the filters are not the
explanation for the AC3 context's no-quran (the old hadith-only B row with two relaxations is the
E0 preflight of `gs-v0-021`, not `gs-v0-010`).

The probe diagnostics cost 13 + 11 + 25 µUSD (49 µUSD total). QA #891 cost 16,861 µUSD at 22:19
and 16,829 µUSD at 22:56 (33,690 µUSD cumulative). These are separate from the AC3 measurement
(140,596 µUSD; 143,784 µUSD including E3). The AC3 tables and recorded numbers are unchanged.

## Correction: gs-v0-010 is HNSW at LIMIT 10, not provider/route

This corrects the preceding follow-up note. The #875 root cause (comment
[7790475898](https://github.com/ahaqqu/KajianQ/issues/875#issuecomment-7790475898)), accepted by
the manager (comment
[7790502487](https://github.com/ahaqqu/KajianQ/issues/875#issuecomment-7790502487)), withdraws the
provider/time/route explanation recorded above. The live retriever uses LIMIT 10 and the store
uses pgvector's HNSW index on both tracks at the default `hnsw.ef_search = 40`; the live
caller-primary and caller-fallback top-10 lists at 22:19 and 22:56 match the local HNSW LIMIT-10
lists exactly. The exact (Seq Scan) nearest hit in the caller-fallback track is `QS. 2:275`
(`9769425c-7700-436d-86cb-09ebb481bd03`), exact fallback rank 1. The local LIMIT-50/1000
"quran-state" lists the probes reported were Seq Scans, so that comparison was not
apples-to-apples.

Key, embedder resolution, model, filters, track, corpus and the fallback column are ruled out. The
serving box returned the local vector with the local paid key (SHA-256
`84956f1b75da535cc0ca6bff9c9d613ad2fc6d860ce6156f8fce29bd5887b909`); the route filter is
`{sourceType:[quran,hadith,kitab]}` with no `filter_relaxed` event, and the fallback column contains
the quran rows (with `hnsw.ef_search=400`, the LIMIT-10 fallback query returns the exact
quran-including top-10). The serving-key fingerprint check is no longer needed.

The AC3 `gs-v0-010` miss stands. The AC3 artifact did not persist per-search top-10 ids; the
evidence supports only that the AC3 numbers were measured on the LIMIT-10 HNSW path (the AC3 run
used the live retriever's limit) and that the context-level no-quran is consistent with, not proof
of, that mechanism; E4's rerank/context-drop possibility is not ruled out. A future re-measure
should use the fixed search, with no paid AC3 re-run now. The 22:19 overall live-answer miss may
still involve other searches/rerank/route effects; the caller-fallback top-10 list is fully
explained.

The root-cause investigation made no new embedding calls; recorded probe spend is 77 µUSD (49 µUSD
in the follow-up probes plus 14 µUSD for the local reference plus 14 µUSD for the two serving-box
test calls made after that local reference: 17+67 tokens = 3+11 µUSD), separate from QA #891 and
the AC3 measurement. The measured tables and E4 are unchanged.
