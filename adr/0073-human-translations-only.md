# ADR-0073: A translation enters the corpus only when a human made it

## Decision

A work is stored with a translation only when a human translation of that work
exists and may be used. A work without one is ingested in its original language
alone, and the answer's rendering into the reader's language is produced when
the answer is written, never stored as a corpus layer and never quoted as the
source's words.

The Arabic is canonical: the citation and its validation resolve against it,
and a stored translation is a display layer beside the Arabic, never a peer or a
basis for retrieval or scholarly reasoning. The raw source is immutable and is
archived through the object-store seam; cleaning and translation write derived
fields, never the source.

The corpus never holds a machine translation of a primary text. A rendering the
product marks machine-made is labelled as such, never presented as the passage's
translation.

## Why

A stored translation is shown to the reader beside the original as a rendering
they can check the source against. That promise is what makes it worth storing.
A machine rendering of a classical text cannot carry it: the reader has no way
to tell an accurate passage from a fluent wrong one, and the citation makes the
rendering look as authoritative as the original it sits beside.

The alternative — translating anyway and labelling it — was rejected. A label
moves the doubt onto every answer that uses the passage without removing it,
and the corpus becomes a mixture in which two passages that read alike carry
different weight.

Where a human translation exists it usually arrives with the edition, compiled
by a named translator and editor, and it is that accountability the stored
layer is worth. Where none exists, the Arabic is the work; the reader's
language is served by the explanation around the quotation, which is plainly
the product's voice, not the source's.

## Consequences

The secondary text layer and the retrieval track built on it stay empty for
such works; they remain part of the model for the works that do carry a human
translation. A stored translation's presence is a label, not a claim of
authority: the Arabic is what an answer cites and what the validator checks.

Retrieval for those works rests on the model reading the original directly for
a question asked in another language. That is a claim about retrieval quality
and must be measured, not assumed, before a work is served without its
translation.

A reading rendering produced while answering is generated and unquoted, so it
can never be cited as the source's words; the citation points at the original.
