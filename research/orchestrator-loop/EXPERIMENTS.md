# EXPERIMENTS — one restatement call for a citation the gate cannot verify

Entries are appended as each experiment ends and never rewritten. Predictions were written in
`BRIEF.md` §6 before the first run. Every paid call is in `data/repair-ledger.jsonl`.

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

(measured next; entry appended when it ends)
