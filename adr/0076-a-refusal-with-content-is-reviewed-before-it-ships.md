# ADR-0076: Every model-written draft is delivered through the paid reviewer

## Decision

The product delivers model-written draft text — an ordinary answer or one that
keeps the canonical refusal sentence beside answer content — only after the
paid reviewer affirmatively passes it. A pure refusal is the one exception: it
is delivered deterministically, without a reviewer call, under its own reread
(ADR-0055).

The pass must be readable. A failing verdict, an unreadable or malformed
verdict, a run with no reviewer wired, and a reviewer call that is skipped all
refuse draft text with the product's refusal copy. The citation pre-gate
screens each draft the reviewer receives at most once, only when it has a
judgeable citation; its outcome is trace content, never a delivery decision.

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
delivered the draft. That left a prompt echo the deterministic fold could not
follow — markup, encoding, wrapping, or a declarative paraphrase — as a shipped
answer whenever the pre-gate cleared the citations or the reviewer was absent.
The fold cannot bound what a model can wrap instructions in, and a word-level
paraphrase is not a fold at all; the delivery path, not the markup, is the defect.

The reviewer is the only check that reads the draft as text. Keeping the
pre-gate as a citation screen preserves its judgment without letting it decide
whether a draft ships, and supplying the generator's instructions lets the
reviewer recognize a paraphrase. Requiring an affirmative, readable pass trades
availability and reviewer spend for the guarantee that no unreviewed draft
text ships; an echo delivered beside a legitimate partial answer costs more than
a refusal on that answer.

Rejected: extending the deterministic fold to more markup forms (unbounded,
and still cannot read a paraphrase); keeping citation clearance as a delivery
decision (citation support cannot attest instruction text); delivering without
an available reviewer or a readable verdict (an unpaid exit); treating the
canonical insufficiency sentence as a classification that exempts an answer
from review (it can ride an instruction echo).

## Consequences

- Every answered question pays the paid reviewer; the citation pre-gate keeps
  its own spend beside it, when the draft has a judgeable citation to screen.
- A missing, skipped or unreadable review refuses draft text instead of
  delivering it, so availability depends on the reviewer being readable.
- The reviewer's contract includes the generator's instructions as reference and
  the broadened instruction-echo fail condition with its exemptions.
- The echo guard stays a backstop; a delivered refusal records the trigger of
  the delivery that happened.
