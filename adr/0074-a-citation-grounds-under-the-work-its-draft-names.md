# ADR-0074: A citation grounds only under the work its draft names

## Decision

A claimed address grounds only when the work it belongs to is unambiguous **after
the draft's own attribution is read**. Three states decide it:

- The draft names a work that is not one of the retrieved claimants: **refuse**.
- The draft names a work that is a claimant: **ground the address to that work
  only**.
- The draft names no work: an address more than one retrieved work claims refuses,
  and an address one retrieved work claims grounds.

The work a draft names is the work text written **immediately before the claimed
address**, in the printed label's own order (`<Work>, <Author>, <Address>`). A name
anywhere else in the answer does not attribute the address. A work-shaped prefix
the gate cannot match to a retrieved label or to a work the corpus declares is
refused, never guessed. The bab a label prints after an address is not compared:
the address is the volume and page that identifies the passage.

The citation formats, the retrieval path, the Quran and hadith rules and the trace
vocabulary are unchanged.

## Why

An address is not unique across works: two works can print the same volume and
page, and a reader told that one work says what another work says has been given a
false attribution. The ambiguity guard catches that only while both works are
retrieved; with one work retrieved, any work's name passed. Refusing to read the
name traded that false attribution for a refusal of a question the corpus answers,
and the same question refused or answered depending on whether the model wrote the
bare address or the full label. Reading the adjoining prefix closes both: the name
the draft writes is compared against the names the evidence carries, and a name the
evidence cannot attest is the fail-closed state, not a guess.

Rejected: scanning the answer for any known title. An answer may name several works
in passing, and a title found anywhere lets the gate assign the citation to a work
the sentence did not attribute it to — the harm this rule exists to prevent.

Rejected: refusing every answer that names any work. That removes the honest
full-label citation the product's own citation instruction requires.

Rejected: letting the paid reviewer judge attribution. The deterministic gate exists
so a fabricated or misattributed citation cannot be delivered; a model judgment is
not a verification.

## Consequences

- A kitab citation grounds on the work the answer named when that work is in the
  evidence, and refuses when it is not; the citation panel, the trace and the
  refusal decision read one rule.
- An address two works print remains refused when written bare; a draft must name a
  claimant to ground it.
- A work text neither the corpus nor the retrieved labels carry cannot be attested,
  so it falls back to the ambiguity rule; the gate never guesses a work.
- The bab a label prints stays descriptive text, not identity: a draft can still
  write a different bab beside a grounded address.
