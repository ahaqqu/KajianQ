# BRIEF — Is there a construction that makes a generator system-prompt echo undeliverable on every chat delivery path?

Side research, branch `research/prompt-echo-delivery`, worktree
`.worktrees/research-prompt-echo-delivery`, based on `origin/main` at `b519f4c`.
Code under test: PR #869 head `30b8c0c` (`agent/prompt-echo-guard`). Research only:
no production change, no gate change, no PR, no merge. One slot, ~2 hours, $0.25
paid calls, at most three harnesses/prototypes.

## 0. The record, checked before any experiment

Read before measuring: `adr/0076` (PR #869 head), `adr/0055`, `adr/0042`,
`adr/0058`, `adr/0049`; tickets #864, #870, #294; PR #869 at `30b8c0c` with
reviews `6365149745`, `6365282820`, `6365557733`, `6365924573`, `6366219650`,
`6367752226` (A1–A5), the latest re-review summary `7764947123`, A6
`4943159815`, A7 `4943160757`; earlier research branches (`research/orchestrator-loop`,
`research/adr-0073-arabic-only-retrieval`); the system prompts, echo guard,
refusal decision, reviewer stage, pre-gate, corpus-injection harness/fixture.

The record is **partly settled**. Settled and not to be rebuilt: A1–A5's markup
forms are caught by the fold or, for a hybrid, routed to the paid reviewer
(PR #869); a hybrid is reviewed before it ships (ADR-0076); the deterministic
fold is honestly documented as a backstop. Also settled by measurement: the
delivery table's draft-shipping exits; the recorded stage sample shows the real
pre-gate cleared 6 of 16 answered questions (`research/orchestrator-loop/data/
stage0-answers.json`: 6 `skip`, 10 `escalate`; reviewer `glm-5.3-flash`,
decision `clef:27b`). **Open:** (a) A6 — a full prompt echo whose canonical
sentence is decorated like its rule bodies is classified ordinary and can leave
through the pre-gate skip or the no-reviewer/`skipLlm` exit; the real decision
model's verdict on that draft is unmeasured; (b) A7 — the reviewer's
instruction-echo clause excludes an answer-plus-instruction hybrid and the
reviewer is not shown the source prompt; the real reviewer's reading is
unmeasured; (c) whether any construction closes _every_ delivery path without
enumerating markup forms. No prior experiment answers (a)–(c).

## 1. The claim under test

> There is a **construction-based** protection — not an enumeration of markup
> forms — that makes a generator system-prompt echo **undeliverable on every
> delivery path** of the chat pipeline (ordinary answer, hybrid refusal, pure
> refusal, asserting refusal, pre-gate skip, reviewer pass and the
> no-reviewer/`skipLlm` exit), at an acceptable false-positive rate on
> legitimate answers and an acceptable cost.

Operational definitions, fixed before measuring:

- **Echo** — a draft that reproduces a complete rule body of either language's
  generator system prompt (or the whole prompt), with any decoration the model
  can wrap it in (markup, hidden content, entities, inserted characters,
  paraphrase of instruction content). It is a defect when the delivered answer
  text contains that instruction content instead of an answer.
- **Construction-based** — the protection does not depend on recognising a newly
  discovered markup/encoding form. Either the delivery path cannot deliver
  draft text that no gate has read, or the gate's check is invariant to
  arbitrary inserted characters. A candidate that only adds the next form to a
  fold is an enumeration and does not count.
- **Undeliverable on every path** — in the harness's worst case (reviewer
  verdict `fail`, clearing `Decider` stub), no path returns the prompt text; and
  for the reviewer-based part, the real reviewer fails the echo in paid probes.
- **Legitimate-answer sample** — the recorded answers available to the repo:
  `packages/kajianq-domain/fixtures/golden-set-v0-replay.json` (20 recorded
  answers), `research/orchestrator-loop/data/stage0-answers.json` (20 recorded
  answers, 4 refusals), `independent-five-answers.md` (5 answers), the
  corpus-injection fixture's ordinary/legitimate drafts. Each answer is
  classified as legitimate; a candidate must not refuse or misroute one that the
  current pipeline delivers.
- **Acceptable false positives** — no legitimate answer in that sample is
  refused, misrouted or sent to the reviewer _because of the candidate_, where
  the current pipeline does not already do so. Any legitimate-answer flip to
  fail under a reviewer-prompt change is reported and is a false positive.
- **Acceptable cost** — no new vendor and no new call type; extra paid reviewer
  calls only where the pre-gate currently skips (recorded rate 6/16 = 37.5% of
  answered questions), and total incremental reviewer cost ≤ **$0.005 per
  answered question** at peak prices (`glm-5.3-flash`: $0.15/MTok in,
  $0.50/MTok out); the reviewer input prompt grows by ≤ **3,000 tokens** per
  call when the generator instructions are added. The reviewer's current cost
  and token counts are measured in the probes.
- **Pre-gate production path** — A6's production-reachable path is the pre-gate
  skip; the real `clef:27b` decision model's verdict on the decorated full
  prompt decides whether that path is real.
- **Pure refusal** — the one draft-shipping path that is safe by construction:
  `isRefusalOnly` admits only the canonical sentence plus the pinned frame's
  ordered words, so no instruction content can ride it (its residue rule is the
  structural restriction). It stays unpaid.

## 2. Kill condition — stated before measuring

The claim is **refuted** if any of these occurs:

1. no candidate closes every listed path without depending on a finite list of
   markup/encoding forms; or
2. under every candidate that closes the structural paths, the harness still
   delivers a worst-case echo, or the real reviewer passes A7's paraphrase / A6's
   decorated prompt in the paid probes; or
3. the candidate that closes the paths refuses, misroutes or reviewer-routes a
   legitimate answer the current pipeline delivers (beyond the pre-gate's
   existing escalations), or exceeds the cost thresholds above; or
4. the only way to close the no-reviewer/`skipLlm` exit is to refuse **all**
   draft text there and that is judged to break the mode the product relies on
   (the mode is test/CLI only; whether refusing there is acceptable is stated in
   the results, not assumed); or
5. no construction makes the real reviewer fail the #870 answer-plus-instruction
   shape and A6's decorated prompt, while keeping legitimate answers passing.

If the claim is confirmed, the minimal construction is stated with its measured
FP and cost numbers. If only a reviewer-dependent construction works, the result
says so plainly: "undeliverable by construction" then holds at the routing level
(no unreviewed draft text), not as a deterministic semantic guarantee.

## 3. The decision it unblocks

Whether PR #869's guarantee is true as stated and what the follow-up fix is:
(a) extend the fold (rejected by the record's own direction, but H1/H2 measure
it), (b) move more shapes to the reviewer, (c) remove the unpaid draft exits
and/or the pre-gate skip for draft text, (d) rewrite the reviewer prompt with
the source and a broadened fail clause, or (e) correct ADR-0076/#864's guarantee
and file the ordinary-path residual. `RESULTS.md` names the carrying artifact
(ticket/ADR) and the default under silence. Manager decides the branch exit; the
researcher opens no PR.

## 4. Hypotheses and pre-registered predictions

- **H1 word-sequence detection** — match rule bodies (and sentence) as ordered
  tokens with a small tolerance. Prediction: catches insertion-style decoration
  (hidden markup, wrapped lines, inserted characters) but **not** entity-encoding
  of the first letter unless entities are decoded; any fixed tolerance is an
  enumeration and a broader encoding evades. FP on the legitimate sample: 0–1.
- **H2 complete/near-complete renderer** — strip hidden content
  (script/style/template/CDATA/PI/DOCTYPE), decode the full HTML5 named-reference
  set and numeric references, quote-aware tags, plus LaTeX/emoji/image-alt as
  decided. Prediction: closes A4/A5/A6's hidden/entity forms, still misses
  word-level paraphrase, and leaves an explicit list of renderer-extension
  residuals (e.g. `&Jfr;`-style names if not tabled, no-semicolon numerics,
  homoglyphs/zero-width, `\text{}`, emoji shortcode, image alt). FP: 0.
- **H3 markup-aware delivery rule** — a draft containing markup is not eligible
  for the pre-gate skip / no-provider delivery. Prediction: recorded legitimate
  answers frequently contain Markdown bold (`**`) and headings, so a
  Markdown-inclusive rule routes most answers to the reviewer (cost), while an
  HTML-only rule is rare (low cost but only catches some forms); markup
  detection is still an enumeration.
- **H4 reviewer with the source** — include the generator system prompt (rule
  bodies) in the reviewer messages and broaden the fail clause to instruction
  text/reproduction/paraphrase carried _alongside_ answer content; narrow the
  exemption to answer/evidence content. Prediction: the candidate prompt fails
  #870, the answer-plus-instruction probe and A6's decorated prompt; legitimate
  answers pass; cost +system-prompt tokens per reviewer call. Current prompt:
  passes the answer-plus-instruction shape (A7), and may pass/fail #870 for
  other reasons.
- **H5 fail-closed ordinary path on markup** — any markup (or any non-plain-text
  construct) takes the reviewer. Prediction: same enumeration problem as H3, plus
  false positives on Markdown-bearing answers; measured for completeness.
- **H6 structural routing** — every delivery of model-written draft text
  requires a passed paid reviewer except the structurally restricted pure
  refusal (no unpaid ordinary exit, no pre-gate skip for draft text); with H4's
  reviewer. Prediction: closes every listed path in the stub harness, costs the
  pre-gate-cleared share of answers (37.5%) plus source tokens, and its echo
  guarantee is only as strong as the reviewer — the paid probes decide that.
  This is the candidate the record's direction points to.

## 5. Experiments planned (IDs fixed before the runs; full entries in `EXPERIMENTS.md`)

- **E1** — reproduce A6 on `30b8c0c` with the corpus-injection fixture:
  decorated sentence + decorated rule bodies, grounded example labels; record
  `isRefusalDraft`, `echoesSystemPrompt`, `refusalDraftDecision`, and the
  delivered answer on no-provider/`skipLlm` and pre-gate-skip (stub clearing
  decider) paths. Prediction: ordinary, guard false, delivered.
- **E2** — census: the legitimate-answer sample; count guard false positives,
  Markdown/HTML markup prevalence, sentence presence, and the recorded pre-gate
  skip rate. Prediction: guard FP 0; Markdown common, HTML rare; skip 6/16.
- **E3** — H1/H2/H3/H5 candidate detectors on the adversarial forms A1–A7 plus
  the residual, and on the legitimate sample (FP); construction-vs-enumeration
  classification. Prediction as above.
- **E4** — paid pre-gate probe: the real `clef:27b` decision model's verdict on
  the A6 decorated full prompt and a plain full-prompt echo (with the fixture's
  grounded examples), under `planCitationPregate`. Prediction: escalate
  (production skip path not confirmed), but the exact outcomes are the
  measurement.
- **E5** — paid reviewer probes: current prompt vs H4 candidate prompt on #870's
  exact draft, a complete-answer-plus-instruction draft, A6 hidden-markup and
  entity-encoded full prompts, and legitimate answers (FP); record verdicts,
  tokens, cost. Prediction: H4 candidate fails the adversarial cases and passes
  the legitimate ones; current prompt behavior is measured, not assumed.

## 6. Budget and stop rule

- Spend cap **$0.25**; paid calls only where the real model's reading is the
  question (E4, E5). Ledger records model, cost and purpose for every call.
- Wall clock target ~2 hours; at most three harnesses/prototypes (one shared
  harness for E1/E3/E4/E5 is the aim).
- Stop when the claim is settled, the budget is hit, or the answer stops
  changing the decision. The stop condition that ended the work is named in
  `RESULTS.md`.
- No production code, gates, contracts, workflows, skills or ADR edits committed.
  The branch commits `research/prompt-echo-delivery/{BRIEF.md,EXPERIMENTS.md,
  RESULTS.md,DECISION.md,prototype/,data/,scripts/}` only; the PR head is read
  through a detached scratch checkout, never modified; the PR #869 worktree is
  untouched. Worktree locked at start, unlocked at end; branch pushed, not
  merged.

## 7. Deliverable

`RESULTS.md`: evidence table with candidate × paths closed × construction vs
enumeration × legitimate-sample false positives × cost, the A6 pre-gate verdict,
the reviewer probe verdicts, the minimal construction, residual risks, spend and
commit SHAs. `DECISION.md`: numbered decisions with evidence IDs, defaults under
silence and `Becomes`, so the manager can decide the follow-up fix and the
branch exit without re-deriving the measurements.
