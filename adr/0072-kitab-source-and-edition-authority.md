# ADR-0072: A kitab is ingested from a typed transcription that carries its printed page, and the work's public-domain status governs its rights

## Decision

A kitab enters the corpus from a **typed transcription that carries the printed
work's own page structure**, not from an OCR of a scan. An answer must quote the
passage verbatim and a translation is built on the text it is given, so
recognition noise in the source becomes wrong evidence in the answer.

Each title records the **printed edition whose pagination it carries** — publisher,
place and year — and that edition alone governs the volume and page a citation
renders. Two digitizations of one work are never blended: a page number is an
edition's fact, and a citation mixing two of them can be checked against neither.

**Rights follow the work.** A classical work carries no copyright, so a
transcription of it is ingested on that basis. A provider that declares no terms
leaves the transcription's own status unstated, and that silence is recorded as a
flagged residual in the dataset register — never presented as a grant, and never
used to imply an agreement that does not exist. Where a rights-explicit
digitization of the same work exists, it is kept as a collation reference and not
as the ingest source.

Every ingested title is attributed in the dataset register in the same change that
introduces its text.

## Why

The product's promise is an exact citation, so the corpus has to carry the page a
reader can turn to; retrieval cannot reconstruct it after the fact. Arabic OCR of
printed pages fails hardest on exactly what makes this corpus trustworthy —
honorifics, diacritics, the names in a transmission chain — and each failure would
propagate into a translation and then into an answer quoting it.

Pagination is edition-specific. A transcription can only be cited against the
edition it was made from, and blending two is the failure that makes a citation
unverifiable while looking precise: the reader has the right work and the wrong
page.

The rights position needs stating rather than assuming. The work is public domain
and the transcription reproduces it, but a provider's silence is not a permission.
Recording the gap keeps the corpus auditable and keeps the project from claiming a
licence it never received.

## Consequences

- The kitab parser binds each chunk to the volume and page its markers name, and
  the citation renders that triple beside the bab.
- The dataset register gains a row per title carrying its edition and its rights
  flag; an unstated licence is a register entry, not a shortcut.
- A second digitization is a collation artifact, never a citation source.
