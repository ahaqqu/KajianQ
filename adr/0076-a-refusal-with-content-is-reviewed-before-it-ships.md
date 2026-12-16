# ADR-0076: A refusal sentence with content is reviewed before it ships

## Decision

A draft that carries the canonical insufficiency refusal beside answer content —
a hybrid refusal — is reviewed by the paid reviewer before it is delivered. Its
review is the ordinary reviewer call; the deterministic citation pre-gate does
not screen it, because that gate judges citation support and not instruction
text. A passing review delivers the draft through the product rules as any
other answer; a failing or unreadable review delivers the reviewer's refusal.

When no reviewer is wired, or the reviewer call is skipped, a hybrid refusal is
not delivered: the product's own refusal ships instead. A pure refusal keeps its
reread (ADR-0055) and its exemption; it is neither reviewed nor reread by this
decision.

The reviewer fails a draft that is not an answer to the question but
instructions addressed to the assistant or a reproduction or paraphrase of the
system prompt, however formatted, wrapped, encoded or marked up — hidden markup
included. The deterministic instruction-echo guard remains a cheap backstop, not
the delivery guarantee.

## Why

The hybrid shortcut treated the refusal sentence as a classification that
licensed skipping the reviewer. A draft can keep that sentence and its grounded
citations while carrying instruction text, and the deterministic fold cannot
enumerate the markup a model can wrap it in: every markup form it learns leaves
the next outside, and a word-level paraphrase is never a fold at all. The
delivery path, not the markup, is the defect: content that no reviewer cleared
must not ship.

Making the hybrid pay the reviewer buys the only check that reads the draft as
text, at the cost of reviewer spend on answers that used to be free and of
refusing a hybrid where no reviewer is available. An instruction echo that ships
is a worse outcome than a refusal on a legitimate partial answer, and the
reviewer is where the product already asks whether a draft is an answer the
evidence supports.

Rejected: extending the deterministic fold to more markup forms (an enumeration
with no bound that still cannot read a paraphrase); delivering the hybrid's
answer part with no reviewer (nothing reviewed it); treating the pre-gate's
citation-support clearance as clearance of instruction text; rereading a hybrid
instead of reviewing it (the draft has answered, so a second reading tests a
sample, not the instruction content).

## Consequences

- A hybrid refusal costs a paid reviewer call and is refused when no reviewer
  is available or the call is skipped.
- The pre-gate no longer removes spend on the hybrid shape; its failure modes
  and cost accounting are otherwise unchanged.
- The paid reviewer's prompt carries the instruction-echo fail condition, with
  its narrowness stated so ordinary and partial grounded answers still pass.
- The echo guard stays a backstop; the guarantee that a system-prompt echo is
  never delivered rests on the review gate.
- A delivered hybrid keeps recording that its draft carried the refusal
  sentence; the trace records the trigger of the delivery that happened, never
  a superseded classification.
- ADR-0055's reread is unchanged: a hybrid is reviewed, not reread.
