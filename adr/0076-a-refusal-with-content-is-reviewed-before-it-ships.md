# ADR-0076: Every model-written draft is delivered through the paid reviewer

## Decision

The product delivers model-written draft text — an ordinary answer or one that
keeps the canonical refusal sentence beside answer content — only after the
paid reviewer affirmatively passes it. A pure refusal is the one exception: it
is delivered deterministically, without a reviewer call, under its own reread
(ADR-0055).

The pass must be readable. A failing, unreadable or malformed verdict, a run
with no reviewer wired, a skipped reviewer call, and a reviewer call that fails
or times out all refuse draft text with the product's refusal copy. The
reviewer's completion is capped, and a failed call refuses within the interactive
wait rather than retrying that wait away. The citation pre-gate screens each
draft the reviewer receives at most once, only when it has a judgeable citation;
it is trace content, never a delivery decision.

The reviewer receives the generator's instructions in both languages as
reference, never as evidence, so it can recognize a reproduction or paraphrase.
It fails a draft that contains instructions addressed to the assistant, or a
reproduction or paraphrase of the generator instructions supplied to it,
whether or not the draft also answers part of the question, however formatted,
wrapped, encoded or marked up. A grounded answer, a draft that answers, quotes
or paraphrases the evidence, and the canonical insufficiency sentence are not
instructions addressed to the assistant.

## Why

An ordinary draft could reach the user without any reviewer reading it: a
citation clearance skipped the paid call, and a run without a reviewer
delivered the draft, so a prompt echo the deterministic fold could not follow —
markup, encoding, wrapping, or a declarative paraphrase — shipped whenever the
pre-gate cleared the citations or the reviewer was absent. The fold cannot bind
what a model can wrap instructions in; the delivery path is the defect.

The reviewer is the only check that reads the draft as text. Keeping the
pre-gate as a citation screen preserves its judgment without letting it decide
whether a draft ships, and supplying the generator's instructions lets the
reviewer recognize a paraphrase. Requiring an affirmative, readable pass trades
availability and reviewer spend for the guarantee that no unreviewed draft text
ships; an echo beside a legitimate partial answer costs more than a refusal. A
reviewer call that fails as a run error leaves neither answer nor refusal, so
its failure is the refusal.

Rejected: extending the deterministic fold (unbounded, and cannot read a
paraphrase); keeping citation clearance as a delivery decision; delivering
without an available reviewer or a readable verdict; treating the canonical
insufficiency sentence as an exemption from review.

## Consequences

- Every answered question pays the paid reviewer; the citation pre-gate keeps
  its own spend beside it, when the draft has a judgeable citation to screen.
- A missing, skipped, failed or unreadable review refuses draft text instead of
  delivering it, so availability depends on the reviewer being readable.
- The reviewer's contract includes the generator's instructions as reference and
  the broadened instruction-echo fail condition with its exemptions.
- The echo guard stays a backstop; a delivered refusal records the trigger of
  the delivery that happened.
