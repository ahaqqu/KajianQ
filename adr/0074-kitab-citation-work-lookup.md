# ADR-0074: A kitab citation is grounded to the work it names

## Decision

1. **A kitab citation's work is read from the text immediately before its address.** The token that ends where the address begins is resolved against the work registry's declared **citation work forms** — the full title, the author, the title with the author, and a curated **short title** — by exact comparison after the work-name comparison form folds Unicode compatibility, the apostrophe family, comma/whitespace and case. The punctuation, closing delimiter, dash, newline or whitespace that separates the token from the address belongs to neither, so the separator the draft wrote does not decide whether the work is read. A short title is declared, never derived by trimming the title or the author.
2. **A named work narrows grounding to that work.** The citation grounds only when a retrieved label carries its address **for the work it names**; the same address printed by another work cannot ground it. A retrieved chunk whose label carries the bare address without a work does not attest a named work.
3. **A bare address keeps the existing rule.** No work token — the address begins the text, a sentence boundary leaves nothing before it, or the text before it is prose that names no work — means the address grounds when exactly one retrieved label claims it, and refuses when more than one does.
4. **The read fails closed.** A label-shaped work token the registry does not carry refuses; a token that names more than one work refuses; a title that names one work beside another work's author refuses. There is no fuzzy, prefix, nearest-name or model-assisted match, and no widening of the cited set: every answer still grounds only to a label retrieval already returned.
5. **Quran and hadith are untouched.** Their label sets, grammars and verdicts are decided exactly as before; the work read applies only to a kitab address.

## Why

A kitab citation's address alone does not identify a passage: several works can print the same volume and page, and the printed label carries the work and author precisely because the address cannot. An address-only read refuses citations a reader can verify — a shortened citation naming the work, the author or a recognised short title — while accepting a draft that names the wrong work when another work prints the same address. A closed vocabulary keeps the check deterministic: the registry already declares how each work is cited, so the answer is whether the draft wrote one of those names, not which name it most resembles.

The direction matters more than the coverage. A fabricated citation is the failure this gate exists for, so an unknown, ambiguous or contradictory attribution refuses rather than falling back to the bare-address rule: grounding by elimination would credit a work the draft did not name. Keeping Quran and hadith out of the read is the same discipline — their labels are already their addresses, and changing their verdicts would be a different decision.

Rejected: fuzzy or prefix matching on work names (a near-miss is how a fabricated attribution gets through); deriving a short title from the title (it would invent names the registry never declared); comparing the bab (the grammar does not read it, so it stays the residual this record does not decide); and letting the citations frame or the reviewer pre-gate decide the work separately (one decision, one owner).

## Consequences

- A citation that names a registered work, or omits one, is decided deterministically; a citation that names an unregistered or contradictory work refuses.
- The work registry carries a declared short title where a work has one, and a work without one is cited by its full forms only.
- The citation gate, the reviewer pre-gate's passages and the citations frame read the same grounding decision, so a citation row and the claim screened against it cannot disagree about the work.
- No new provider call, no schema change and no re-ingestion: the read uses the labels retrieval already returned.
- **Revisit when** drafts are observed naming a work by a spelling the registry does not declare; a printed address is shared by two works the reader cannot tell apart from the label; or the corpus begins citing a work whose author or title collides with another's.
