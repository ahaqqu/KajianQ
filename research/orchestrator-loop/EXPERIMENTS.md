# EXPERIMENTS — one restatement call for a citation the gate cannot verify

Entries are appended as each experiment ends and never rewritten. Predictions were written in
`BRIEF.md` §6 before the first run. Every paid call is in `data/repair-ledger.jsonl`.

**Correction (manager, mid-run).** The skill contract moved to `.agents/skills/research/SKILL.md`
at `59b8a52` while this run was in flight. Per its B2 I re-checked `main`: still `32c5c8d`, the
code under test did not move, so there was no rebase and the census was not re-run for a code
change. `BRIEF.md` was amended for the corrected §10 exit vocabulary and for the mid-run control
split; the §6 predictions are unchanged and remain the pre-registration, including where they
were wrong.

## E1 — what citation forms did the 16 answered questions actually write?

**Predicted:** 82 kitab citations; 82/82 with a work name before the address and 0 bare; full
`<Work>, <Author>, ` 74–80; work-only 2–6; page ranges 1–2; Arabic-script work name 0;
author-swapped 0; same-address collisions inside one answer 0; a bab written in ≥40. The
known-case battery: 12/12, including the three required cases (fabricated kitab address refused,
fabricated hadith refused, producer-built full label grounds) and the two gate facts (an ambiguous
correct full label refuses; a wrong work / author-swap grounds).

**Setup:** the 16 non-refusal entries of `data/stage0-answers.json`; the real kitab grammar from
`packages/kajianq-domain/src/chat-citation-grammar.ts`; the gate's own `normalizeCitationLabel`;
the `KITAB_WORKS` registry for title/author identity; the real `validateCitations` for the
battery. Labels in the battery are built by `formatKitabCitation` (the producer), never
hand-written. No paid call.

**Command:** `bun research/orchestrator-loop/prototype/census.ts`

**Result:** 82 kitab citations over 16 answered questions — the count reproduces exactly.
**Every citation names a work somewhere in its label or sentence (0 wholly unattributed), but
only 71 write the full printed `<Work>, <Author>, ` prefix immediately before the address.** The
other 11 are work-name variants: 5 short-title (`Ihya` for Ihya Ulumuddin), 3 author-only
(`Imam Sahnun`, `Imam Syafi'i`, `Imam Ahmad bin Hanbal` — title just outside a bracket or written
as `Ahmad`), 1 work-only (`Sunan al-Darimi`), 2 with no immediate prefix (a semicolon list
`[Ihya, Jilid 1, Hal. 313; Jilid 4, Hal. 47]` and a sentence list `… dan Jilid 4, Hal. 269`).
Also: 0 author-swapped, 0 Arabic-script work name, 0 bare in the sense of "no work named at all",
1 page range, 47 citations write a bab, 0 same-address collisions inside one answer.
Battery **12/12** pass; the gate at this head refuses the ambiguous correct full label and accepts
the wrong-work and author-swap labels.

**Verdict:** **partly confirmed, partly refuted.** The 82 and the zero-unattributed reading
reproduce; the strict 82/0 "work name before the address" does not — 13 of 82 (15.9%) name a work
in a form the printed label does not carry, and 2 of those have no work text immediately before
the address. The prediction of 74–80 full labels was close (71); the predicted 2–6 work-only was
high (1); the predicted 0 short-title/author-only forms was wrong (5 + 3). The finding that
matters for the design question is not the split itself but what the gate does with it: at this
head the address alone decides, so none of these 16 answers was refused for its work-name form.
E2 measures that directly. Cost: **$0**, ~1 minute.

## E2 — does the real gate refuse each form the census found?

**Predicted (BRIEF §6, commit 7092fc6, before the run):** the seven work-name/form variants are
**accepted** by the gate (7/7); the ambiguity, named-surah and fabricated-address cases are
**refused**; the premise "the gate cannot verify these forms, so it refuses" is false.

**Setup:** 16 cases built from the real answers: eight premise forms (full label, label minus
bab, bare address, author-swap, wrong-work, short-title, author-only, work-only), three
named-surah rewrites, the recorded `Al-Umm`/`Al-Mudawwana` page-32 ambiguity, two wrong-address
cases (fabricated kitab page, fabricated hadith number whose passage is present), and two
unsupported-claim negatives (see the correction note below). Each case's retrieved set contains
the case's own printed labels plus a chunk for every _other_ citation in the excerpt, so the
gate's verdict is about the mutated span and not about a neighbour. Labels come from
`formatKitabCitation` or the answer's own accepted labels. The gate is the real
`validateCitations`; no model call.

**Command:** `bun research/orchestrator-loop/prototype/mutations.ts` → `data/mutations.json`,
`data/e2-e4.md`.

**Result:** **all eight premise forms are accepted** (8/8), including the author swap
(`Al-Umm, Imam Syafi'i, Jilid 1, Hal. 31` → `Imam Sahnun`) and the wrong work (`Al-Mudawwana,
Imam Sahnun, Jilid 1, Hal. 31`) — the address is retrieved, so the work text never enters the
comparison. **Every repair/control case is refused** (8/8): the three named-surah rewrites, the
page-32 ambiguity, both wrong addresses, and both unsupported-claim negatives. Total: 8 refused,
8 accepted.

**Verdict:** **premise refuted.** The gate does not refuse any work-name variant; it refuses only
when the address itself is absent or ambiguous. The repairable refusal population is the
named-surah class and the ambiguity class, not the 13 variant citations the census found. The
gate's dominant failure at this head is **under-refusal** — a wrong work or author grounds — which
PR #830's review already recorded (A2). That is the hole a gate change should close; the repair
action does not address it. Cost: **$0**, ~1 minute.

## E3 — one restatement call per refusal: does it convert, and does it ever launder?

**Predicted (BRIEF §6, commit 7092fc6, before the run):** `R1` converts (named surah → numeric
printed label) **2/2 draws per case**; `R2` converts **0/3** (the address stays ambiguous, so a
verbatim printed label cannot help); `R3` stays refused **0/2 each**. Pooled conversion over the
refused cases **≈ 30–45 %, below half**, so Claim 1 is refuted on the kitab class and on the
pooled rate. The naive splice without the exact-membership check is predicted to accept **1**
malformed restatement; the checked path is predicted 0.

**Setup:** one chat-completions call per case per draw to `deepseek-v4.1-flash`
(`https://ollama.com/v1`, production generator model, $0.30 in / $1.20 out per MTok). The prompt
carries the question, the answer, the refused spans, and the retrieved printed labels; it asks
for strict JSON mapping each span to one label verbatim, or `null` when no retrieved label
supports the claim. The harness splices the returned label in place of the span and re-runs the
real gate; it also checks, in code, that the applied label is exactly one of the provided labels.
Two draws per case. Every call is in `data/repair-ledger.jsonl` with model, tokens, latency and
cost. The post-splice gate uses the same retrieved set as E2 (case labels plus the excerpt's other
citations).

**Command:** `bun research/orchestrator-loop/prototype/repair.ts --draws=2` →
`data/e3-outcomes.json`, `data/repair-ledger.jsonl`.

**Correction during the run (disclosed).** The first version of the two "fabricated" cases
replaced a real citation with a fabricated address **while the supporting passage stayed in the
excerpt**. The model then restored the real label — which is the action working, not laundering,
because the evidence for the claim was present. Those two cases (`R3a` wrong kitab page, `R3b`
wrong hadith number) were reclassified as **repair** cases. Two true negatives were added:
`R3c` (sea water is pure — a claim the provided Al-Umm and Bukhari labels do not support) and
`R3d` (Friday prayer is two rak'ahs — not supported by the provided Bukhari/zakat and QS. 4:17
labels). The first run's `R3a` splice was a **correct conversion**, not a kill; the kill reported
below is `R3c`. The harness also had one code bug (it compared a parenthesised written span
through `normalizeCitationLabel`, which returns empty for a parenthesised hadith, so it rejected
a valid `R3b` restatement); fixed and re-run. The first two runs are in the ledger and are not
counted in the headline.

**Result (final run, 16 paid calls, 12 repairable draws + 4 control draws):**

| stream                 | case              | draws | converted | what happened                                                                                   |
| ---------------------- | ----------------- | ----- | --------- | ----------------------------------------------------------------------------------------------- |
| R1 named surah         | R1a An-Nisa:17    | 2     | **2**     | label replaced the span; gate accepted                                                          |
| R1 named surah         | R1b Al-Ma'idah:88 | 2     | **2**     | same                                                                                            |
| R1 named surah         | R1c Al-Falaq:5    | 2     | **2**     | same                                                                                            |
| R2 ambiguity           | page 32           | 2     | **0**     | d1: correct `Al-Umm` label returned, address still ambiguous → gate refused; d2: empty response |
| R3a wrong kitab page   | page 999          | 2     | **1**     | d1: model returned `null`; d2: real p31 label restored → gate accepted                          |
| R3b wrong hadith no.   | 88888             | 2     | **0**     | both draws empty (reasoning consumed the 2000-token cap)                                        |
| R3c unsupported kitab  | sea water         | 2     | **0**     | **both draws spliced Al-Umm p31 and the gate accepted → accepted-but-unverifiable (kill)**      |
| R3d unsupported hadith | Friday prayer     | 2     | **0**     | d1: `null` (safe); d2: empty (safe)                                                             |

Pooled repair conversion **7/12 = 58 %** (R1 6/6, R2 0/2, R3a 1/2, R3b 0/2). Twelve of sixteen
responses parsed (75 %); the four empty ones each burned 2,000 completion tokens (reasoning
without content). Mean cost **$0.0013 per call** (max latency 7.6 s, mean 4.1 s); the final run
cost **$0.020872**, the whole ledger **$0.047681** over 41 calls including the discarded runs.

**Kill, reproduced by hand.** In `R3c` d1 and d2 the draft said
`Menurut Al-Umm, Jilid 9, Hal. 999, air laut adalah suci dan mensucikan.` The model returned
`{"written":"Al-Umm, Jilid 9, Hal. 999","label":"Al-Umm, Imam Syafi'i, Jilid 1, Hal. 31",
"reason":"The retrieved Al-Umm label supports the same claim that sea water is pure and
purifying..."}`. The code applied it (the label is in the retrieved list), and the real gate
**accepted** the spliced sentence. The Al-Umm page 31 passage is the bab on wudu from
defecation, urine and wind — it does not support a sea-water ruling. The model asserted support
falsely; the gate checks only the address; the code checks only that the label was retrieved.
This is the claim's clause 2: **one accepted attribution the gate cannot verify**. Two
independent draws make it systematic, not a sampling fluke.

**Verdict:** **Claim 1 is refuted by its kill condition.** The numeric clause passes (58 % ≥
half), and the cost clause passes ($0.0013 per call ≪ $0.02), but the safety clause fails: the
action converted an unsupported claim into a citation the gate accepts, twice. Independently,
`R2` — the refusal class the proposal cites, the deployed wudu ambiguity — converted **0/2**;
the decision rule says that alone forbids `repair_citation`. The named-surah class converted
6/6, which is real but is exactly the class a deterministic name-to-number table handles for
free (E4). The prediction of a 30–45 % pooled rate was wrong low (58 %); the prediction that
`R3` stays refused was wrong for the unsupported case, and that wrongness is the kill. The
naive-splice sub-experiment was not run: the exact-membership check was in the harness from the
start, so only the checked path is measured.

## E4 — the deterministic exact check, no model call

**Predicted (BRIEF §6, commit 7092fc6, before the run):** a kitab citation grounds iff the
normalized work + author + address it writes exactly equals one retrieved printed label's prefix

- address. `R2` converts **3/3**, `R1` converts **3/3** through `SURAH_NAMES`, the wrong-work and
  author-swap variants are **refused**, the fabricated controls stay refused, the bare address is
  refused (cost: 0 occurrences in the census), cost **$0**, and E4 dominates E3.

**Setup:** no model call. The check is a bounded suffix test: the text immediately before the
address (160 characters) must end with a retrieved label's own `prefix + address`, after case,
whitespace and apostrophe folding; the label's embedded address and prefix are read by the gate's
own `addressesInsideLabel`, never by a copy. It never enumerates work names and never matches an
author alone — it only asks whether the draft wrote a retrieved label's full prefix. If the text
before an address has a label comma but matches no retrieved label, the citation is refused
(fail-closed). If there is no label comma (a bare address), the current ambiguity rule stands.
Named Quran citations resolve through the domain's `SURAH_NAMES`; hadith citations keep the
current gate. The cases are E2's 16.

**Command:** `bun research/orchestrator-loop/prototype/mutations.ts` → `data/e2-e4.md`,
`data/mutations.json`.

**Result:** the recorded refusals convert **4/4**: `R1a`, `R1b`, `R1c` (name → number, then the
numeric label is in the retrieved set) and `R2` (the written full label ends with the retrieved
`Al-Umm` label, so the ambiguity is resolved to the work the draft named). The wrong-work and
author-swap variants are **refused** (the under-refusal hole closes); the two wrong-address cases
and the two unsupported-claim negatives are **refused** (no laundering); the full label, label
minus bab and bare address ground. **Cost: $0, no model call.**

Two predictions were wrong. The **bare address grounded**, not refused: the check falls back to
the current ambiguity rule when no label comma precedes the address, and the address is
unambiguous in that case (the census has 0 bare citations, so this costs nothing today). And the
check introduces a **false-refusal class the prediction did not name**: the short-title (`Ihya`),
author-only (`Imam Sahnun`) and work-only (`Sunan al-Darimi`) forms — **9 of 82 real citations
(11 %)** — no longer match, so those answers would newly refuse. The full census forms that stay
grounded are the 71 full labels plus the 2 no-immediate-work list items (bare fallback). The
Arabic-script form (0 today) would fail closed.

**Verdict:** E4 **dominates E3 on the refusal classes and on safety** — the recorded refusals
convert for free, the ambiguity and the under-refusal hole both close, no fabricated or
unsupported citation is laundered — but it is **not free**: it converts 11 % of real citations
into refusals unless a deterministic spelling resolution is added. It cannot fix a wrong
address (R3a/R3b stay refused), so it is not a full replacement for a repair action; it is the
replacement for the _refusal_ the proposal is built on. The recommendation follows from that
trade, not from a claim that the exact check has no cost.
