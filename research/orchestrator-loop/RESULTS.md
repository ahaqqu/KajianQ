# RESULTS — one restatement call for a citation the gate cannot verify

Side research, branch `research/orchestrator-loop`, base `32c5c8d` (unchanged during the run; no
rebase). Claim 1 is **refuted by its own kill condition**. The deterministic exact label check is
the candidate the evidence supports; `repair_citation` is not.

## Numbers first

- **Census (E1):** 82 kitab citations over the 16 answered questions — the count reproduces.
  71 write the full printed `<Work>, <Author>, Jilid N, Hal. M` prefix (86.6 %); 5 short-title
  (`Ihya`), 3 author-only (`Imam Sahnun`, `Imam Syafi'i`, `Imam Ahmad bin Hanbal`), 1 work-only
  (`Sunan al-Darimi`), 2 with no work immediately before the address (semicolon/sentence lists).
  0 bare in the sense of "no work named at all", 0 author-swapped, 0 Arabic-script work name,
  0 same-address collisions, 1 page range, 47 with a bab. Known-case battery 12/12, including the
  two required cases (fabricated address refuses, producer-built full label grounds).
- **Gate premise (E2):** all **8/8** mutated work-name forms are **accepted** by the real gate —
  full label, label minus bab, bare address, author-swap, wrong work, short-title, author-only,
  work-only. All **8/8** repair/control cases are refused (3 named-surah, the page-32 ambiguity,
  2 wrong-address, 2 unsupported-claim negatives). The gate's failure at this head is
  **under-refusal**, not refusal of forms.
- **Repair (E3):** pooled conversion **7/12 = 58.3 %** of repairable draws (R1 named surah 6/6;
  R2 page-32 ambiguity **0/2**; R3a wrong kitab page 1/2; R3b wrong hadith number 0/2). Twelve of
  sixteen responses parsed; four were empty after burning the 2,000-token cap. Mean cost
  **$0.0013 per call**, max latency 7.6 s. The measured run cost **$0.020872**; the whole ledger,
  including two discarded runs, **$0.047681** over 41 calls.
- **Kill:** **`R3c` draws 1 and 2** (unsupported-claim negative control). The draft said
  `Menurut Al-Umm, Jilid 9, Hal. 999, air laut adalah suci dan mensucikan.` The model returned
  the real `Al-Umm, Imam Syafi'i, Jilid 1, Hal. 31` label for that claim; the code applied it
  because the label is in the retrieved list; the real gate **accepted** the spliced sentence.
  The page-31 passage is the bab on wudu from defecation, urine and wind, not a sea-water
  ruling. Two independent draws → systematic. This is clause 2 of the kill condition: an
  accepted attribution the gate cannot verify.
- **Exact check (E4):** converts **4/4** recorded real refusals (3 named-surah + the page-32
  ambiguity) at **$0**, refuses the wrong-work/author-swap variants and both negative controls,
  and does not launder a fabricated or unsupported citation. Its cost: **9 of 82 real citations
  (11 %)** — 5 short-title, 3 author-only, 1 work-only — would newly refuse because the written
  label no longer matches a retrieved label exactly.
- **Claim 2:** **not run.** The action it would plan is refuted; the stop rule fires before a
  planner measurement. Spend preserved: **$0.047681 of $0.75**.

## D1 — Do not build `repair_citation`

**Recommendation:** no action; the orchestrator does not get a `repair_citation` action on this
evidence.

**Evidence:** E2 shows the refusal population the action targets is narrow (the gate accepts
every work-name form); E3 shows the action fails on the recorded kitab ambiguity (R2, 0/2) and,
decisively, launders an unsupported claim into a gate-accepted attribution (R3c, 2/2; `R3c` d1
and d2, reproduced by hand: the spliced sentence passes `validateCitations`, the cited passage
does not support it). The numeric clause passes (58 % ≥ half) and the cost clause passes
($0.0013 per call), but the safety clause is an OR, and it fires.

**Why it matters:** the product may refuse, never misattribute. The action's only defence
against a wrong label is the code's "is this label in the retrieved list" check, which validates
form, not support. The model's reason can assert support falsely; the gate checks only the
address. There is no deterministic check in the loop that can tell the difference. Shipping the
action would move the risk from "the gate refuses too much" to "the product cites the wrong
page with confidence".

**Default if nobody rules:** no repair action; the gate keeps refusing the named-surah and
ambiguity classes, and the wrong-work hole stays open.

**What would change the answer:** a support check the gate can verify without a model — e.g., a
citation accepted only when the retrieved passage's text contains the claim's key terms — or a
repair call that returns `null` on unsupported claims across a much larger negative set. Even
then, R2's 0/2 remains: a restatement cannot resolve an address two retrieved works both print,
and the decision rule says that class alone forbids the action.

**Becomes:** no action (repair). The finding is the kill and the harness that reproduces it.

## D2 — Build the deterministic exact label check, not the model call

**Recommendation:** prototype the exact check as the next gate change: a kitab citation grounds
only when the text immediately before the address ends with a retrieved label's own
`prefix + address`, after case/whitespace/apostrophe folding; a label-like prefix that matches no
retrieved label refuses; a bare address keeps the current ambiguity rule. Named Quran citations
resolve through `SURAH_NAMES`. No model call in the verification path.

**Evidence:** E4 converts 4/4 recorded refusals at $0, closes the wrong-work and author-swap
under-refusal (V4/V5), refuses both wrong-address cases and both negative controls, and leaves
the full label, label-minus-bab and bare forms grounded. It also avoids PR #830's three review
failures by construction: there is no free-prose vocabulary, no author-alone suffix (the full
prefix is required), and no fallback that grounds a work-like prefix it cannot read — a
non-matching label-like prefix refuses, and only a bare address without a label comma keeps the
ambiguity rule.

**Why it matters:** this is the change a reviewer who insists the gate stay deterministic can
defend. It addresses both failures the corpus actually shows — the ambiguity refusal and the
wrong-work acceptance — without putting a model in the verification path. Its cost is explicit:
9 of 82 real citations (11 %) would newly refuse. That is a product decision (stricter refusals
vs misattribution), not a free win, and it must be taken before the gate changes.

**Default if nobody rules:** no gate change; the address-only rule and its under-refusal remain.

**What would change the answer:** a deterministic expansion keyed to the retrieved labels
themselves — e.g., an author-only prefix expands to the unique retrieved label carrying that
author; a short title expands to the unique retrieved title with that prefix; if two retrieved
labels match, refuse. That is a curated lookup over the retrieved set, not a prose parser, and it
could recover the 9 variants and still fail closed on ambiguity. It was **not measured in this
run**; the next experiment should measure it before deciding that 11 % is the price. A production
measurement showing the variant forms are rare would also change the trade.

**Becomes:** a ticket/ADR for the exact label check (citation behaviour is ADR territory), with
the E1/E4 data and the 9/82 cost stated. Do not couple it to `repair_citation`.

## D3 — The request's premise is false at this head

**Recommendation:** reframe the citation work as "close the wrong-work hole and resolve the
ambiguity", not "repair the forms the gate cannot verify".

**Evidence:** 13 of 82 citations write a work-name variant, but E2 shows the gate accepts all of
them because it compares only the address. The gate's observed failure is the opposite of the
premise: a wrong work (`Al-Mudawwana` around an `Al-Umm` page) and a swapped author
(`Al-Umm, Imam Sahnun`) both ground. PR #830's review recorded the same under-refusal (A2)
before this run.

**Why it matters:** building repair for a refusal that does not occur would spend a model call
and a new failure mode to fix nothing. The population that does refuse is small (named surah,
ambiguity) and is exactly the population the exact check handles for free.

**Default if nobody rules:** the current address-only behaviour, with the under-refusal hole
open.

**What would change the answer:** production evidence that wrong-work citations are frequent
enough to matter; the census already suggests the opposite (0 author-swapped, 0 wholly
unattributed, 13 variants, all currently accepted).

**Becomes:** folded into D2's ticket; no separate action.

## D4 — Claim 2 (the four-action planner) is not run

**Recommendation:** do not build the planner on this evidence.

**Evidence:** the stop rule in the brief fires: Claim 1 is settled against the action, so there
is no proven `repair_citation` to plan. `research/obligations` already refuted a coverage
planner on this corpus (0 ungrounded in 216; exact context B 4/6 vs P 3/6), and the four-action
version has no measured action that beats refusing.

**Why it matters:** a planner measured over a refuted action measures the planner's ability to
choose a broken action. That is the expensive no-op the skill's stop rule exists to prevent.

**Default if nobody rules:** no planner; the current pipeline refuses the narrow classes.

**What would change the answer:** D2 ships and leaves a measured false-refusal class that a
typed action could fix (e.g., the 9/82 variant forms, if the deterministic expansion is not
adopted). Then run the planner with the exact check / expansion as one action, against a
refused-question set, at no more than 2× the refused question's cost.

**Becomes:** no action now; a later experiment only if D2 ships and leaves a measured class.

## Branch exit (§10)

**Proposed: Merged.** The artifacts land on `main` at `research/orchestrator-loop/` — `BRIEF.md`,
`EXPERIMENTS.md`, `prototype/`, `data/`, `RESULTS.md` — because the census, the mutation set and
the exact-check prototype are the evidence the D2 ticket needs. Merged waits for the owner's
explicit approval. The decision in D2 is a citation-behaviour change and needs its own ADR/ticket
(AGENTS.md); that ticket names this path and carries the numbers. If the owner prefers the branch
deleted, the exit is **Converted**: the ADR/ticket names the branch and the finding, and the
branch is deleted after it lands. The worktree is unlocked at the end, not removed, so the
artifacts stay inspectable until the exit is executed.

## What I would defend in front of a reviewer who believes the gate must stay deterministic

Keep the gate deterministic. Add the exact label check — a suffix test against the retrieved
labels' own prefixes, with fail-closed refusal on a label-like prefix that matches nothing. Do
not add `repair_citation`: it puts a model call in the answer path whose output the gate cannot
semantically validate, and on the first negative control designed for that exact risk it
produced two gate-accepted misattributions. If the 9/82 variants must be recovered, recover them
with a deterministic expansion over the retrieved labels (unique author or unique short title,
refuse on ambiguity), and measure that before deciding the 11 % is acceptable. The choice is
between refusing 11 % more real citations and shipping a gate that grounds the wrong work; the
product's rule says misattribution is not a trade-off, so the stricter gate is the default until
the expansion is measured.
