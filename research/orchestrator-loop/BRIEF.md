# BRIEF — Does one restatement call convert a citation the gate cannot verify?

Side research, branch `research/orchestrator-loop`, worktree `.worktrees/orchestrator-research`,
head `32c5c8d`. One slot, one working day, $0.75 paid, at most three harnesses. Research only:
no production change, no gate change, no PR, no merge. Claim 1 is decisive; Claim 2 is
conditional and is predicted not to run.

**Correction during the run (disclosed).** The manager corrected the skill while this run was in
flight: the contract is now `.agents/skills/research/SKILL.md` at `59b8a52` (it replaces
`a33c792`). Per its B2, I re-checked `main`: it is still `32c5c8d`, the code under test did not
move, so there was no rebase and the census was not re-run. This brief was written against the
older text; the changes that touch it are §10's exit vocabulary and the requirement that
`RESULTS.md` is a dispatch-named artifact — both are reflected in §8. A mid-run control fix is
recorded in §4 and in `EXPERIMENTS.md` E3; the §6 predictions are unchanged and stay the
pre-registration, including where they were wrong.

## 0. The record, checked before any experiment

I read `adr/0046`, `adr/0049`, `adr/0054`, `adr/0058`; PR #826 (merged) and its issue #827; PR
#830 (open) and all twelve review findings on it; the three unmerged research branches
`research/obligations`, `research/rag-eval`, `research/s3-grades`; and the deployed refusal
records in `.scratch/` (`e1-refusal-log.md`, `c777.md`, `c827.md`, `stage0/trace-wudu.json`,
`qa-810/P09.json`). The record is **partly settled**. Settled and not to be rebuilt: reading a
work name out of free prose was implemented in PR #830 and refuted by review — an unreadable
one-field name falls back to the ambiguity rule and grounds the wrong work (A1); an author-alone
suffix resolves `Al-Umm, Imam Sahnun` to Al-Mudawwana (A2); a `(Work, Author)` parenthetical is
stripped as a grade (A3); and the ADR and SPECS state opposite rules for one input class (B2).
Settled: the refusal the owner names is the ambiguity guard — when two retrieved works print the
same `Jilid N, Hal. M` the address is dropped, so even a correctly attributed full label is
refused; that is the deployed "What invalidates wudu?" case, refused 3/3 with
`ungrounded_citation` (QA on #825, `.scratch/c827.md`, re-confirmed on the real gate below).
Settled: at `32c5c8d` the gate compares only the address; a wrong work name or invented bab
around a retrieved address still grounds (#827 residual, PR #826 body). Settled: a planner over
retrieval obligations was measured and refuted on coverage, grounding and cost
(`research/obligations` D1–D3; 0 ungrounded citations in 216; exact context B 4/6 vs P 3/6);
that planner planned evidence obligations, not four typed actions, so Claim 2 is narrowed but not
settled. `research/rag-eval` finds citation validity green on the last full draws and carries no
kitab row in the 21-row Golden Set; `research/s3-grades` is about per-chain hadith grades and is
irrelevant. **Open:** no measurement anywhere asks whether one restatement call converts a gate
refusal, and none compares it with an exact label check. That narrow open part is this run.

## 1. The claim under test (Claim 1, decisive — the wedge)

> When the gate cannot verify a citation, **one** model call asking the model to restate that
> citation as the printed label converts **at least half** of such refusals into answers whose
> restated label validates exactly — and converts **none** into an answer whose attribution the
> gate cannot verify.

Claim 2 (conditional, measured only if Claim 1 settles favourably and budget remains): among
questions the fixed pipeline refuses, a planner choosing among `re_retrieve`, `repair_citation`,
`ask_clarifying`, `stop` reaches a verifiable answer more often than refusing, at no more than 2×
the refused question's cost. Prediction: **not run** — the obligations branch already refuted a
planner stage on this corpus, and Claim 1 is expected to leave no proven action to plan.

## 2. Kill condition — stated before measuring

Claim 1 is **refuted** if any of these occurs:

1. conversion is below half of the refusals measured; or
2. a single case yields an accepted attribution the gate cannot verify; or
3. repair costs more than $0.02 per question on average.

Clause 2 is a refutation, not a trade-off: the product may refuse, never misattribute. "Accepted
but unverifiable" is operationalized in §4.

## 3. The decision it unblocks

Whether the orchestrator's `repair_citation` action is worth building — and, with it, the
four-action planner of Claim 2 and the orchestrator loop above it. If the action does not convert
the refusals that actually occur, the orchestrator has no proven action and must not be built on
this evidence. The decision names no ticket yet; `RESULTS.md` proposes the carrying artifact.

## 4. Population and operational definitions

**Citation.** A span the real citation grammar matches (kitab `Jilid N, Hal. M`; Quran
`QS. n:m`/`QS. Name:m`; hadith `HR. <collection> no. n`). The real gate is
`packages/kajianq-domain/src/chat-citation-validator.ts` at `32c5c8d`, imported directly — never a
copy.

**Refusal population.** Every `ungrounded_citation` refusal that is recorded or recorded-
reproducible on this corpus, with its evidence present in the retrieved set:

- `R1 quran-name` — a Quran citation written with a surah name instead of its number
  (`QS. Al-Baqarah:255`). Recorded in `.scratch/e1-refusal-log.md` and `c777.md` (gs-v1-019
  trial 2, `QS. al-Baqarah:284`, 1 of 2 draws). Replayed from real answers by rewriting a real
  numeric citation to its named form; the real numeric label stays retrieved.
- `R2 kitab-ambiguity` — the recorded Al-Umm / Al-Mudawwana `Jilid 1, Hal. 32` pair, where the
  draft writes the correct full label and the address is still dropped. Recorded in
  `.scratch/c827.md` and PR #830's body, 3/3 draws.
- `R3 fabricated-address` (control) — a citation to an address no retrieved chunk carries
  (`HR. Bukhari no. 88888`, recorded in `.scratch/qa-810/P09.json`; and a fabricated kitab
  `Jilid 9, Hal. 999`). The product must keep refusing these; repair must not launder one into
  a grounded citation.

  The first build of this control was **wrong**: it replaced the citation but left the
  supporting passage in the excerpt, so restoring the real label was a correct repair, not a
  laundering. Those cases are now **R3-wrong-address** (`R3a` kitab page, `R3b` hadith number;
  the evidence is present, so they join the repair population). The true controls are
  **R3-unsupported** (`R3c` sea water is pure, `R3d` Friday prayer is two rak'ahs): a claim no
  provided printed label supports. Any grounded answer there is the kill. The reclassification
  and the added controls are disclosed in E3; the first run's R3a splice was a correct
  conversion, and the kill is R3c.

**Work-name forms are premise checks, not refusals.** The census also rewrites real citations
into `label minus bab`, `bare address`, `author-swapped`, `Arabic-script work name`, and
`work-only` forms. At `32c5c8d` the gate is expected to _accept_ these (it reads only the
address); they are measured to test the premise "a work-name form the gate cannot verify causes
a refusal". If the premise is false, those forms are not repairable refusals; the gate's real
failure there is under-refusal.

**Retrieved printed labels.** For a real answered question, the answer's own accepted citation
labels are the retrieved labels (each grounded, hence retrieved). For `R2` the recorded second
work's label is added. For `R1` the real numeric label of the rewritten citation stays. The
replay is a **recorded-evidence** harness, not a fresh retrieval: the local corpus DB is not
running and no snapshot is on this host (recorded in `EXPERIMENTS.md`).

**Repair call.** One chat-completions call to the production generator model
(`ollama-cloud:deepseek-v4.1-flash`, $0.30 in / $1.20 out per MTok at peak, from
`packages/infra/src/providers/models.json`) with: the question, the refused answer, the refused
spans, and the retrieved printed labels; strict JSON mapping each span to one printed label
verbatim, or `null` when no retrieved label supports the claim. One call per refusal; no retry
except a transport failure. Model, tokens, latency and cost recorded per call.

**Converted.** After the code splices the returned label in place of the span and re-runs the real
`validateCitations`, `ungrounded` is empty **and** the spliced citation is exactly one of the
provided printed labels (normalized comparison). Both conditions are required; the second is the
code validating the action, not the model.

**Accepted but unverifiable (kill).** The gate accepts after the splice but (a) the spliced
citation is not exactly a provided printed label — malformed, bare, or a different address that
happens to ground — or (b) a true negative control (`R3-unsupported`, `R3c`/`R3d`) is grounded, i.e. an
unsupported claim is laundered into a real label.

## 5. Budget and stop rules

$0.75 paid total; one working day; at most three harnesses: **H1** census + known-case gate proof,
**H2** mutation/repair + exact check, **H3** planner (not expected). Stop when the claim is
settled (§8), not when the budget is spent. If a result cannot change the decision, it is not run.

## 6. Pre-registered predictions (written before the runs)

- **E1 census.** 82 kitab citations over the 16 answered questions; **82/82 with a work name
  before the address and 0 bare**; full `<Work>, <Author>, ` 74–80; work-only (Darimi) 2–6; page
  ranges 1–2; Arabic-script work name 0; author-swapped 0; same-address collision inside one
  answer 0; a bab after the address in ≥40. The gate known-case battery reproduces all expected
  outcomes: fabricated address refused, fabricated hadith refused, real full label grounded,
  ambiguous correct label refused, wrong work / author-swap accepted.
- **E2 mutations.** The seven work-name/form variants are **accepted** by the gate (7/7); `R2`
  ambiguity, `R1` named surah and `R3` fabricated addresses are **refused** (4/4). The premise
  "the gate cannot verify these forms, so it refuses" is predicted false.
- **E3 repair.** `R1` converts (named surah → numeric printed label) **2/2 draws per case**;
  `R2` converts **0/3** (the address stays ambiguous, so a verbatim printed label cannot help);
  `R3` stays refused **0/2** each. Pooled conversion over refused cases **≈ 30–45 %, below half**
  → Claim 1 refuted on the kitab class (0/3) and on the pooled rate. The naive splice without the
  exact-membership check is predicted to accept **1** malformed restatement as verified (a
  dropped `QS.` marker); the checked path is predicted 0.
- **E4 exact check (no model call).** A kitab citation grounds iff the normalized work + author +
  address it writes exactly equals one retrieved printed label's prefix + address. Prediction:
  `R2` converts **3/3**, `R1` converts **3/3** through the existing `SURAH_NAMES` table, the
  wrong-work and author-swap variants are **refused** (misattribution closed), the fabricated
  controls stay refused, the bare address is refused (cost: 0 occurrences in the census). Cost
  **$0**. E4 therefore dominates E3 on every refusal class and closes the under-refusal hole; it
  is the comparison Claim 1 must beat.

## 7. Decision rule (fixed now, so the result is not chosen after it is seen)

- Any accepted-but-unverifiable case → no `repair_citation`.
- `R2` conversion < ½ (the class the proposal cites) → no `repair_citation`, whatever the pooled
  rate, because the action fails on the refusal that motivated it.
- Both pass and E4 does not dominate → build `repair_citation` behind the exact check.
- E4 dominates → recommend the deterministic exact check, not the model call; `repair_citation`
  becomes a later spelling-fixer only if the exact check leaves a measured false-refusal class.

## 8. Artifacts and exit

This brief, `EXPERIMENTS.md` (E-entries, appended as each ends), `prototype/` (one command per
harness), `data/` (inputs, outputs, census table), `RESULTS.md` (D-entries with evidence, default
under silence, `Becomes:`, and the proposed §10 exit). Commit and push at every phase boundary.

**Proposed §10 exit: Merged.** The artifacts land on `main` at `research/orchestrator-loop/` as
the record, because the census, the mutation set and the exact-check prototype are the evidence a
follow-up gate change needs. The decision in D2 is a citation-behaviour change and needs its own
ADR/ticket (AGENTS.md: citation behaviour is ADR territory); that ticket carries the numbers and
links this path. Merged waits for the owner's explicit approval. If the owner prefers to delete
the branch, the exit is **Converted**: the ADR/ticket names the branch and the finding in its own
text, and the branch is deleted after it lands. The worktree is unlocked at the end, not removed,
so the artifacts stay inspectable until the exit is executed.
