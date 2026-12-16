# ADR-0075: A parent section's LLM summary is trace-only orientation, never evidence

## Decision

Every ingest keeps generating one LLM-written summary per parent document — a surah, a hadith section or a kitab chapter — stored on the parent's metadata. Its model is the configured summarizer role.

That summary is read in exactly one place: the user-facing Trace, where a retrieved passage's parent section shows its summary once per parent section, labelled as machine-written orientation. It is never part of the assembled context, never evidence a citation can rest on, and never read by the answer path — the generator's context and prompt, the assembler, the citations frame and the citation validator stay without it.

## Why

The summary describes a section's theme; it gives a reader checking an answer the chapter-level orientation the retrieved passage alone lacks. That is a real reader-facing value, but it is not the source's words: a model's paraphrase of a chapter must not become ground an answer stands on, and keeping it out of the assembled context is what lets the trace show it without widening what an answer may rely on.

The cost is paid at ingestion for every corpus, so the summary earns its place only if something a reader sees consults it. Showing it in the Trace is that use; stopping generation until a different consumer exists would lose the orientation, and generating it on demand later would pay for the same call without keeping the stored summary.

## Consequences

- The parent document's metadata carries the summary; the trace's technical layer shows it as an optional labelled field, once per parent section, absent when the parent has none or it is blank.
- The summary is written in Indonesian; the Trace's English label names that language rather than setting an English heading over Indonesian text.
- The cited-sources layer never carries it, and the answer path never receives it.
- The store seam stays domain-agnostic: it exposes the parent's opaque metadata and the product selects the summary.
- The summarizer's model is configuration; changing it is an operator choice, not a change to this decision.
