---
name: research
description: Deep research before code when the mechanism is unknown — a bug that survived two fixes, a technology the repo has never used, a design choice that needs evidence rather than opinion — and for side research that runs beside shipping work without blocking it. Carries the record check, the falsifiable brief, the three evidence streams, harnesses that prove themselves, pre-registered predictions, the experiment log, the stop rule, the decision brief and the branch exit.
source: project
---

# Research

A hard problem fails in two directions, and they cost differently. A guess produces a patch that
silences the symptom, and the bill arrives later as a regression nobody can explain. Unbounded
research produces notes nobody can act on. This skill is the discipline between them: a bounded
investigation that ends in a decision the manager can take.

The `researcher` role (`.agents/roles/researcher.md`) runs it. The manager dispatches it when the
mechanism or the evidence is missing; the researcher never ships production code.

## 0. Check the record before you buy an experiment

The repository is its own literature: ADRs, closed tickets with the probes that closed them, review
threads, and earlier `research/` branches. Twenty minutes here saves a day of measurement, and it
stops you re-litigating a decision the record already made.

Three outcomes, and only one of them starts experiments:

- **Settled** — an ADR, a trace, or a prior experiment already answers it. Cite it, write one
  paragraph, stop. Research that repeats a settled measurement is the most expensive kind of no-op.
- **Partly settled** — the record fixes part of the answer. Narrow the claim to the open part; a
  claim that restates the settled part will be refuted by work that already exists.
- **Open** — nobody has measured it. Say so, and name what you searched.

The record includes our own research branches, and they rot: a research branch that nobody ended
holds findings nobody can find. §10 ends them.

**Done when** the brief opens with one paragraph: what the record already says, what you searched,
and which of the three outcomes applies.

## 1. Write the brief before the first experiment

A research brief is one screen, written before the first experiment, and it changes what you find:

- **The question as a falsifiable claim.** Not "why is retrieval bad" but "queries that name a
  book and a number fail because the address is not in any retrievable text". A claim can be
  killed; a topic cannot.
- **The kill condition.** The observation that would refute the claim, stated in advance. If you
  cannot name one, the claim is not a hypothesis yet: name the observation that would surprise you,
  or narrow the claim until one exists, and start measuring only then. When neither is possible
  the claim is not ready: return the brief to the manager with the claim restated as a hypothesis
  and what is missing. A brief that cannot fail cannot end.
- **The decision it unblocks**, by name: the ticket, the gate, the approach choice.
- **What evidence settles it** — a measurement on this corpus, a document that states a
  guarantee, or a prototype that behaves one way under a test.
- **The budget**: wall-clock, spend, and the maximum number of prototypes, under the role's ~150k
  billed input tokens / ~150 requests. Stop rules are decided when stopping is cheap, not when it
  is expensive.
- **The deliverable**: a decision brief with recommendations, not a pile of findings.

**The artifact contract.** The brief, the experiment log, the results file (`RESULTS.md`) and any
prototype are committed on the `research/<slug>` branch at the paths the dispatch names: the
manager's task text names the brief's file, the log's file, the results file, the prototype
directory and, for a bug, where the failing test lives. This skill does not choose them — it cannot
invent repository structure, and two researchers left to their own layout produce two branches the
manager cannot read. Start only when the dispatch names them; ask the manager for them, because an
artifact the dispatch never located is unpublished work, and unpublished artifacts are lost work.

**Done when** the brief is committed at that path, before the first experiment.

## 2. Measure the distribution before you build

The first measurement is a census of the failure in the real system — the actual answers, the
actual corpus, the forms that actually occur — not a prototype and not a fixture. A prototype
aimed at a failure that never happens measures a hypothetical, and the tidy table it returns will
read as evidence.

The census decides which experiment is worth building. A failure that appears in every sample and
one that appears in none call for opposite designs, and the difference between them is a count you
can take in an hour.

**Done when** a table over real output exists, the failure is counted and classified by form, and
the census includes two cases whose answer is known in advance — the real gate's verdict on a
fabricated address and on one real printed label.

## 3. Separate the three streams

Three streams feed a research answer, and they carry different weight:

- **Reported** — papers, vendor documentation, an open-source implementation's source, a forum
  thread. It tells you what to try and what has failed for others. A lead, never a verdict.
- **Measured** — a number produced by a harness you ran, on the corpus this repo actually serves.
- **Recorded** — what this repo already observed: traces, logs, closed tickets with their probes,
  earlier experiment logs. Evidence about our system, but not a fresh measurement, and it carries
  the conditions under which it was taken.

Label every claim with its stream. A citation that transfers poorly is worse than no citation:
technique papers report on English, general-domain, well-formed text, and a corpus of classical
Arabic with isnads is a different distribution. Record what the source measured, on what data, and
whether that data resembles ours; "the paper says so" is not evidence for a decision.

Search with the mechanism in mind, not the symptom: the symptom's vocabulary ("answer is wrong")
finds other people's symptoms, while the mechanism's vocabulary ("address not in retrievable
text", "lexical mismatch", "ranking fusion") finds the technique that moves it.

**Done when** every claim in the brief carries its stream, and every measured claim cites an
experiment ID.

## 4. Build a harness that can be wrong, then prove it right

A prototype that reports numbers has one job before its numbers count: show that it reports a known
case correctly. Feed it a case whose answer you already know — a query that must find a known row,
a quote you inserted on purpose, a score you can compute by hand. If the harness fails the known
case, it is the bug, and an investigation that skips this step measures its own mistakes.

The trap is subtle because the wrong harness produces plausible numbers. A rank read as an index
gives a tidy table that means nothing. Before trusting a surprising result, verify one row by hand
— open the database, print the chunk, read the answer — and only then explain the aggregate.

Reuse before you rebuild: an earlier branch's harness is already proven, and a second harness for
the same measurement is a second thing to be wrong. Keep it small enough to re-run — one command
per experiment, deterministic inputs, a fixed sample when the corpus is large. A harness that
cannot be re-run makes its results unverifiable, which is the same as not having them.

**Done when** the harness reproduces a known-good and a known-bad case for the experiments that
follow, and one command re-runs it.

## 5. Enumerate hypotheses, and pre-register the prediction

The instinct on a hard problem is to tune the knob in front of you. The better move is to list the
mechanisms that could produce the symptom — the address is absent from retrievable text; the
vocabulary is not shared; the fixture encodes one of several valid answers; the evidence is present
and the prompt refuses anyway — and design one measurement that separates them.

Diversity beats cleverness. Four differently shaped attempts (a paraphrase, a hypothetical answer
passage, a quote-shaped passage, a rewritten query) move more rows than one attempt tuned four
times, because the shapes fail differently. When a result is a wash, that is data: say so plainly
and move to the next shape rather than fitting the one that nearly worked.

Before each experiment runs, write the number you expect and the direction it moves. A prediction
committed in advance turns a null result into a refutation; without one, a flat result reads as a
failed experiment and invites the same experiment run again with a different sample.

**Done when** each experiment carries its prediction, written before the run.

## 6. Keep an experiment log with stable IDs

The log is the spine of the eventual brief, and negative results are its most reusable part. One
entry per experiment, appended to the file the dispatch named — the log is append-only, so a
correction is a new entry:

```text
E<n> — <one-line question>
Predicted: the number and direction, written before the run
Setup: what ran, on what data, in what configuration
Command: the exact invocation
Result: the table, including the cases that did not move
Verdict: confirmed | refuted | inconclusive — and what the next experiment is
Cost: spend and wall-clock
```

Stable IDs let the brief cite evidence in one token (`E7`), and let a later investigator check
whether a conclusion still holds. An experiment with no result is still an entry: "the probe
returned nothing" is a finding about the probe.

**Done when** the log entry exists before the next experiment's entry — its `E<n>` ordering and
commit history show it.

## 7. Distrust surprising results in both directions

A result that is too good is usually a harness bug; a result that is too bad is usually a sample
that cannot discriminate. Before writing either down, ask:

- Would this result be different if my assumption were false? If not, the experiment tests nothing.
- Did the sample contain the case the claim is about? A fixture set that lacks the failure cannot
  demonstrate the fix.
- Does the aggregate hide a bimodal reality? Ten of twelve improved and two collapsed is not "a
  modest gain" — name both effects.

Report the losing cases by ID. A brief that cites only its wins is advocacy, not research.

**Done when** the brief names at least one result that did not move and one case the sample could
discriminate.

## 8. Stop when settled

The budget is a ceiling, not a target. One experiment that kills the claim ends the research, and
one that confirms it beyond doubt ends it too: the remaining budget buys nothing, and an
investigation that continues past its answer spends attention that belonged to the next question.

Stop at whichever comes first: the claim is settled, the budget is reached, or the answer stops
changing the decision. A partial brief with honest limits beats a complete one nobody reads.

**Done when** the brief names the stop condition that ended the work.

## 9. End with a decision brief

Research ends when the manager can decide. The brief is numbered decisions, each one page-short:

```text
D<n> — <decision> (<recommended option> or "hold")
Evidence: E3, E7 — one line each on what they showed
Why it matters: the consequence of getting it wrong
Default if nobody rules: what happens under silence
Becomes: ticket | ADR | no action — the artifact that carries the decision out of this branch
What would change the answer: the measurement or event that reopens it
```

Every decision carries a default under silence, so no owner answer is a blocking requirement for
progress on unrelated work — and so a decision postponed is visibly a decision, not an oversight.
A recommendation without a default is a demand; a default without a recommendation is indecision.
`Becomes` is what stops a brief from being a document the branch swallows.

**A model call made mandatory on a delivery path carries its budget in the brief.** When a decision
makes a model call mandatory on a delivery path — or materially grows its input — the brief records
the input size, the timeout and retry budget, a measured worst-case latency on a long input, and the
user-visible failure path and copy: the provider's timeout and retry budget is the user's wait, and a
failure with no mapped product outcome leaves the request with neither an answer nor a refusal.

**Done when** every decision's evidence IDs resolve to log entries, every decision carries a default
under silence and a `Becomes`, and a decision that makes a model call mandatory on a delivery path
(or materially grows its input) records that budget.

## 10. Exit: hand back, and close the branch

The researcher's output is a brief, an experiment log, and — when the subject is a bug — a failing
test that pins the mechanism. It is not a production change, not a gate change, and not a merge.

When the finding is a fix, the manager dispatches implementation carrying the brief, and the
implementer owns the code. When the finding is a decision, the manager relays the brief and the
default. When the finding is "the harness was wrong", say so in the log and re-run: that entry is
the most valuable one in the file.

Every branch ends in one of three states. The manager proposes the exit and records it in
`RESULTS.md`: on the branch before it is retired, or in the merge that lands the findings. The
researcher's last commit ends at the decision brief; the exit line is the manager's. A **Merged**
exit waits for the owner's explicit approval, while **Converted** and **Abandoned** are the
manager's to execute. The branch is never the only home of a finding:

- **Merged** — the manager names the merged home, defaulting to the paths the dispatch named: the
  brief, the log, `RESULTS.md` and any prototype the finding needs land on `main`.
- **Converted** — the ADR, ticket or skill that carries the decision names the branch and the
  finding in its own text, then the branch is deleted.
- **Abandoned** — the manager posts the one-line reason on the ticket that prompted the research
  and closes it, filing a ticket for the purpose when none exists; then the branch is deleted. A
  branch that ends without a line is the sediment this section exists to prevent.

**Done when** the exit is recorded where its state requires — the finding on `main` at the
dispatch's paths (Merged), the converting document naming the branch and the finding (Converted),
the closed ticket carrying the reason (Abandoned) — and the branch is pushed or deleted to match.

Before the manager acts on a brief, it verifies at least one of the numbers itself. A research
result that cannot be reproduced by its reader is a rumour with a bibliography.

## Side research

Side research is investigation that runs beside shipping work: the line keeps merging while a
question is settled in the background. It is the common case here, so it has its own budget shape.

- **One slot, never the line.** The researcher holds one subagent slot; the other keeps shipping.
  Nobody waits on the answer, and the main line does not pause for it.
- **Smaller budget, stated up front.** The role's ~150k billed input tokens / ~150 requests still
  binds, and the side budget is the smaller of the two: one working day, at most three harnesses,
  and a spend cap the dispatch states as a number. A blocking investigation can afford more because
  it stops everything else; a side one cannot.
- **Smaller claim.** One decision, not a survey. If the question needs a survey, it is not side
  research yet — that is the signal to promote it to a blocking investigation.
- **Rebase onto `main` before writing the brief.** The main line moves while you work; re-run the
  census if `main` changed the code under test, because a census of last week's behaviour is a
  recorded result about a different system.
- **Retire the branch when the question changes.** If the main line's change answers the question,
  removes the failure, or changes what the decision would do, stop and report that. The most common
  waste in side research is finishing a brief about a system that no longer exists.
- **Experiments run close to home first.** Local harness, then a replay of recorded answers, and
  only then a deployed branch, which is the manager's act, not the researcher's, because the
  staging host serves the public site; the window ends at the next deploy of `main` — a push or a
  dispatch — not at a timer, and the report states it. A research branch has no PR, so `ci.yml` has
  not judged the artifact that ships, and the way back is re-dispatching Staging on the last good
  `main` SHA, not a `git revert`.
- **Findings come back even when the answer is no.** "This does not work, here is the number" ends
  the question as usefully as a yes, and `Becomes: no action` records it.
