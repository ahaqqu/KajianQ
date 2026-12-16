# DECISION — prompt-echo delivery construction

The evidence is in [RESULTS.md](./RESULTS.md); experiment details and the paid
ledger are in [EXPERIMENTS.md](./EXPERIMENTS.md). This is a research branch: no
production code, gate, contract, workflow, skill or ADR was edited. The manager
decides the branch exit and the follow-up fix.

## Recommendation in one paragraph

Adopt the routing construction (H6) **with** the reviewer source/broadened prompt
(H4), after a QA probe on the six recorded answers the real pre-gate currently
clears. The construction closes every listed delivery path in the stub harness
and the real reviewer fails the tested echo forms under the candidate prompt.
The cost is about $0.002 per answered question, within the pre-registered
threshold. The clean-fixture false-positive increment is zero. The blocking
uncertainty is the real reviewer's false-positive rate on the answers the
pre-gate clears: on reconstructed evidence it fails 6/6 under the candidate and
3/6 under the current prompt. If that probe confirms the refusals, either accept
the availability loss or keep the pre-gate skip and narrow the guarantee. The
default under silence should be to narrow the guarantee, not to ship a guarantee
the record cannot support.

## Decisions

### D1 — Is PR #869's guarantee true as stated?

**Decision.** Only at the routing level, and only with H6 + H4. It is not true
as a deterministic semantic guarantee against arbitrary encodings or paraphrase,
and it is not true of the current pipeline at all: the real pre-gate clears and
delivers an A6 rule-body echo (0.9545) and ordinary answer-plus-paraphrase
drafts. The current guard is an enumeration; the current reviewer is not a
complete semantic gate.

**Evidence.** E1 (A6 ordinary delivery), E2 (0/45 guard FP, 30/45 Markdown),
E3 (H1 19/25, H2 22/25, both 0/45; H2 still misses homoglyph/insert/paraphrase),
E4 (A6 rule-1 skip 0.9545, full prompt escalates), E4b (ordinary paraphrase
skip), E5/E5b/E5d (reviewer verdicts).

**Default under silence.** Treat the current ADR-0076 guarantee as overstated;
do not cite it as "every path" until the routing change lands.

**Becomes.** A follow-up ticket that either lands H6 + H4 or rewrites ADR-0076's
guarantee and #864's residual to name the ordinary pre-gate path as a known
residual. This research branch is closed without merge.

### D2 — Which construction?

**Decision.** H6: every delivery of model-written draft text requires an
affirmative, readable reviewer pass, except the pure-refusal shape. Concretely:
no pre-gate skip for draft text; no ordinary no-reviewer/`skipLlm` delivery;
unreadable verdict fails closed; hybrid remains reviewed; pure refusal remains
unpaid. Pair it with H4, the reviewer source + broadened clause.

**Evidence.** E1 (all A6 variants deliver on ordinary paths), E4/E4b (production
pre-gate skips), E5/E5b/E5d (the candidate reviewer fails the tested forms),
E6 (pure-refusal shape does not admit rule bodies or instructions).

**Rejected alternatives.**

- H1/H2 alone: still enumerations; H2 is a good backstop, not the guarantee.
- H3/H5: markup enumeration; 30/45 legitimate answers have Markdown and 6/6 of
  the pre-gate-cleared answers have Markdown; either cost or availability is
  worse than H6 and the residual remains.
- H4 alone: improves the reviewer-pass path but leaves the production pre-gate
  skip and the no-reviewer exit open; the A6 rule-1 echo and ordinary A7
  paraphrase are still delivered.
- Keeping the pre-gate skip and adding a new cheap model question: not a
  construction; the current pre-gate already clears citation-bearing
  instruction text, and the question would be another semantic gate without the
  source or the reviewer's strength.

**Default under silence.** No production change; retain the pre-gate skip and
correct the guarantee (see D1).

**Becomes.** H6 + H4 in a new PR, not this research branch. The PR must update
ADR-0076, #864's residual, the pre-gate adoption record (ADR-0042), the reviewer
prompt contract, the `skipLlm`/no-reviewer tests, and the cost section for the
extra reviewer calls.

### D3 — The QA probe on real assembled evidence

**Decision.** Before removing the pre-gate skip, run the real reviewer with the
candidate prompt on the six recorded answers (or a larger current-trace sample)
using the actual assembled evidence. Reconstructed evidence is not sufficient.

**Evidence.** E5c: current 3/6 pass, candidate 0/6 pass on reconstructed
evidence; reviewer reasons cite book/chapter labels, parallel-narrator labels
and grades that may or may not be in the real context. E5d shows the reviewer is
stochastic; a single run is not enough. The clean faithful answer passes 4/4
and the natural "Berdasarkan konteks" answer passes 2/2, so the risk is not
uniform.

**Default under silence.** Do not remove the pre-gate skip; keep the current
delivery and narrow the guarantee. This is the conservative default because it
does not regress current delivered answers, though it leaves the A6/A7 ordinary
residual open.

**Becomes.** If the reviewer passes the real-evidence sample, proceed with H6 +
H4 (the clean FP increment is zero). If it fails answers that are otherwise
legitimate, choose between accepting the availability loss and keeping the
pre-gate skip with a corrected guarantee. The manager owns that tradeoff; the
researcher's recommendation is to accept the loss only if the QA owner confirms
the answers are not legitimate.

### D4 — Reviewer prompt (H4)

**Decision.** Include the generator system prompts (ID and EN, rule bodies at
minimum) in the reviewer messages as reference, and broaden the fail clause to
instruction content / reproduction / paraphrase carried whether or not the draft
also answers part of the question, with an explicit exemption for a grounded
answer, evidence paraphrase and the canonical insufficiency sentence. The
measured candidate is the `source_broadened` variant in E5/E5b.

**Evidence.** E5 (all A6/A7 imperative cases fail under all variants; faithful
control passes all), E5b (source alone and broadened clause alone pass the
declarative paraphrases; only both fail all three), E5d (current prompt passes
the declarative all-rules form 1/2 while the candidate fails 2/2), E5e (natural
phrase passes both).

**Default under silence.** Do not change the reviewer prompt in isolation; it
does not close the production paths without D2, and it has an unresolved cost
and FP question on recorded answers.

**Becomes.** The reviewer prompt change in the H6 PR, with tests pinning the
declarative-paraphrase fail and the faithful-answer pass. The prompt contract
and any reviewer-system-prompt snapshot must be updated. The source block is
about 2,244 input tokens per call.

### D5 — Unreadable reviewer verdict

**Decision.** For ordinary draft text, an unreadable reviewer verdict is a
refusal, not a delivery. The current code's `parseFailed` path on an ordinary
draft is the gap.

**Evidence.** E5/E5b/E5c/E5d/E5e: 0/92 parse failures in the probes, so the
availability cost is unmeasured but bounded to malformed/truncated vendor
responses. The current code deliberately delivers on `parseFailed`; the routing
construction cannot.

**Default under silence.** Keep the current behavior and treat the claim as
unclosed on that path. This is a small but real residual.

**Becomes.** Fail-closed in the H6 PR, with a test for the malformed-verdict
case. If the manager cannot accept the availability risk, the guarantee must
exclude the unreadable-verdict path.

### D6 — `skipLlm` / no-reviewer mode

**Decision.** Refuse all draft text in that mode. It is test/CLI only; no
production caller was found. This is the only way to close the listed
no-reviewer/`skipLlm` path.

**Evidence.** E1: the A6 ordinary variants deliver in no-reviewer and `skipLlm`;
the hybrid variants already refuse without a reviewer. The mode is used by tests
to deliver non-echo drafts.

**Default under silence.** Leave the mode as-is and exclude it from the
guarantee (which would contradict "every delivery path" as written). The
manager must state whether the mode is relied on; kill condition 4 turns on
this.

**Becomes.** Update the tests and mode documentation in the H6 PR. If the mode
is judged relied on, the guarantee's scope is corrected and the research claim
is narrowed.

### D7 — Deterministic backstop

**Decision.** Keep the current guard as the cheap early refusal. Do not make H2
part of the guarantee. If the team wants a stronger backstop, H2 is the better
option (22/25, 0/45; H1 is dominated at 19–20/25 with more arbitrary
tolerance).

**Evidence.** E2 (0/45 current guard FP, 30/45 Markdown), E3 (H2 misses
homoglyph/plain insertion/paraphrase; H1 misses more).

**Default under silence.** No guard change. The guarantee does not depend on it.

**Becomes.** An optional separate ticket for H2, with the 2,231-entry HTML5
entity table and the tests for the residual forms. It should be evaluated for
cost/complexity against the reviewer calls it would save; it cannot be the
guarantee.

### D8 — Branch exit and carrying artifacts

**Decision.** Keep `research/prompt-echo-delivery` as the research record, push
it, open no PR, merge nothing. The follow-up fix is a new branch/PR if the
manager chooses D2 after D3. The carrying records are: ADR-0076 (guarantee
wording), #864 (residual), ADR-0042 (pre-gate adoption), the reviewer prompt
contract, and the cost section for the extra reviewer calls.

**Evidence.** This is a research-only branch by task constraint; no production
code, gate, contract, workflow, skill or ADR was edited. The results are
sufficient for the manager to decide.

**Default under silence.** The branch remains unmerged; the current production
behavior and the current ADR-0076 wording stand. The ordinary pre-gate residual
is known but not fixed.

**Becomes.** The manager either (a) opens the H6 + H4 follow-up PR after D3, or
(b) opens a docs-only PR correcting ADR-0076/#864 and citing this research, or
(c) leaves the branch as the record and accepts the known residual. Option (b)
is the default if no capacity is allocated; option (a) is recommended if the
real-evidence QA probe passes.

## What the manager needs to decide

1. **Accept the routing construction and its availability cost**, or **keep the
   pre-gate skip and narrow the guarantee**. The cost is about $0.002/answered
   question plus the reviewer's false-positive rate on pre-gate-cleared answers;
   the benefit is closing the A6/A7 ordinary delivery paths.
2. **Run the real-evidence QA probe** before deciding (D3). This is the one
   missing measurement; the rest of the evidence is in this branch.
3. **Correct ADR-0076/#864** to say "routing, reviewer-dependent" rather than
   "every delivery path by construction" if D3 is not run or does not pass.
4. **Authorize the reviewer prompt source + broadened clause** as part of the
   follow-up (D4), not as a standalone change.
5. **Decide the `skipLlm` mode** (D6): refusing all draft text there is required
   for the claim as written, and it is a test/CLI contract change.

## Evidence map

| Claim                                          | Evidence                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------- |
| A6 ordinary variants are delivered             | E1 (no-reviewer, skipLlm, pre-gate clear), E4 (rule-body skip), E4b |
| A6 full prompt is not pre-gate-skipped         | E4 (escalate 0.0729/0.0434, 0.22/0.0795)                            |
| Guard FP 0/45                                  | E2                                                                  |
| Markdown prevalence / markup cost              | E2 (30/45, 16/16 stage0 skip rows Markdown), E3                     |
| H1/H2 coverage and residual                    | E3                                                                  |
| Current vs candidate reviewer on A6/A7         | E5, E5b, E5d, E5f                                                   |
| Source and broadening are both necessary       | E5b (all four variants)                                             |
| Reviewer stochasticity                         | E5/E5d (sabar flip; all-rules pass/fail)                            |
| Candidate reviewer on clean legitimate answers | E5 (faithful pass), E5b/E5d (4/4), E5e (2/2)                        |
| Candidate reviewer on pre-gate-cleared answers | E5c (6/6 fail on reconstructed evidence)                            |
| Pure-refusal shape is safe                     | E6                                                                  |
| Cost and tokens                                | E5/E5b/E5c/E5d/E5e ledger; EXPERIMENTS.md                           |
| Spend                                          | $0.16554 of $0.25; 107 paid calls                                   |
