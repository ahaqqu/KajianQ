import type { Chunk, RunContextService } from "@app/rag-core";
import { knownCitationLabels } from "./chat-citation-labels";
import { citationSpansIn } from "./chat-citation-normalize";
import {
  citationResolutionsIn,
  groundingLabelsFor,
  type CitationResolution,
} from "./chat-citation-grounding";

// Re-exported so the gate's public surface (the domain barrel, the reviewer
// pre-gate's claim spans, the eval scorer's injected grammar) is unchanged by
// the split: the scan and the comparison form are one subject and one import
// path. `addressesNamedBy` joins them because it IS the comparison form's other
// half: the addresses a citation names are what the per-address rule compares,
// and the eval's injected grammar reads the same declaration rather than a
// second implementation of the range's semantics. `citationLabelsOf`,
// `knownCitationLabels` and `knownLabelsByChunk` join them from
// `chat-citation-labels`, the label side the comparison form is built from.
// `groundingLabelsFor` lives in `chat-citation-grounding`, the one owner of the
// decision this surface exposes.
export {
  addressesNamedBy,
  addressesNamedByLabel,
  declaresAddressList,
} from "./chat-citation-addresses";
export {
  citationCandidatesIn,
  citationSpansIn,
  normalizeCitationLabel,
} from "./chat-citation-normalize";
export { citationLabelsOf, knownCitationLabels, knownLabelsByChunk } from "./chat-citation-labels";
export { citationResolutionsIn, groundingLabelsFor, type CitationResolution };

/**
 * Deterministic citation validator (spec §3.3 step 7): every
 * citation in the answer must correspond to a chunk actually retrieved in the
 * same request. Pure string work — no LLM, no engine-domain leakage; the
 * label formats are data on the chunks.
 *
 * Two directions are checked, and both matter:
 *
 * - **Grounded**: which retrieved chunks' citation labels the answer cites.
 * - **Ungrounded**: which citation-shaped spans the answer carries that exist
 *   in no retrieved chunk. This is the safety-critical direction — a
 *   fabricated citation (`QS. 9:99`, `HR. Bukhari no. 99999`) is exactly the
 *   silent failure this validator exists to catch, and it must be caught
 *   whether the model wrapped it in brackets or wrote it in prose.
 *
 * Detection is deliberately **grammar-driven, not bracket-driven**: only spans
 * matching the product's citation grammar count as citation attempts. A
 * generic bracketed word (`[Peringatan]`, `[not found]`) is not a citation —
 * treating it as one would convert every dhaif-warning answer into a refusal,
 * a false positive that would train reviewers to distrust the gate.
 *
 * A Quran citation written with a surah *name* (`QS. Al-Baqarah:255`) is
 * compared as the numeric label the reviewed name table maps it to
 * (`QS. 2:255`); it grounds exactly when that numeric label is retrieved, so an
 * unknown name or an unretrieved address still refuses. The reviewer records
 * each mapping on the trace, so the substitution is visible rather than silent.
 * A named range resolves its declared addresses the same way, one by one. The
 * system prompt still instructs the model to cite "exactly as its source label"
 * (which the assembler renders verbatim), but the gate no longer relies on the
 * model obeying that spelling.
 *
 * A kitab span is a **citation span with a work beside it**: the text the draft
 * wrote immediately before the address is passed to {@link groundingLabelsFor},
 * so a draft naming the wrong work refuses and a draft naming the retrieved work
 * grounds that work's page. The scan still names the span's address; what the
 * work check narrows is which retrieved label the address may ground on.
 */

/**
 * Check the draft's answer: which retrieved labels its citation spans ground
 * (`grounded`), and which citation-shaped spans in the text exist in no
 * retrieved chunk (`ungrounded`).
 *
 * **One scan, one rule, both directions.** The scan produces the normalized
 * candidate spans and {@link groundingLabelsFor} decides each one; `grounded` is
 * exactly the union of those decisions, so the two directions cannot disagree
 * about what the answer cited, and no retrieved label is recorded as grounded
 * on an occurrence the scan did not read as a citation. A label whose characters
 * sit inside a longer address word (`… no. 50102`), behind a marker glued to a
 * preceding visible word character (`XHR.`, `1HR.`), or inside a span the scan
 * merged with a bare marker is therefore not grounded — the scan judges the
 * citation attempts it can read, and the boundaries it cannot read are the
 * accepted residuals recorded on `chat-citation-normalize`. A markdown emphasis
 * wrapper is not one of those boundaries: it is formatting the comparison form
 * drops, so the scan reads through it and the label it wraps is judged like the
 * bare shape.
 *
 * **The list is in text order, and that order is the contract.** Entries follow
 * the answer's citation spans left to right — within one span, the addresses its
 * declaration names in declared order — never retrieval order or a grammar's
 * traversal; a mixed Quran/hadith answer is pinned to the order its draft wrote
 * it in. Each array holds one entry per distinct label, at its first appearance:
 * a draft that writes `QS. 2:255` twice yields one `grounded` entry, not two, so
 * "position" means position among distinct labels, and an occurrence is not the
 * unit of this list. The review event persists the array as it is, so a reader
 * may rely on position, not only on membership.
 *
 * Matching is on the normalized form, so a model that reflows whitespace or
 * appends a grade parenthetical is not falsely accused; and a retrieved label
 * whose text the answer extends (the model added `(Sahih)` to an ungraded
 * chunk) still counts as grounded through the same rule's extension branch.
 *
 * **A citation that names a LIST of addresses is checked address by address
 * (ADR-0049), by {@link groundingLabelsFor}.** The Quran range is such a form:
 * `QS. 3:1-2` names `QS. 3:1` *and* `QS. 3:2`, so it grounds exactly when the
 * retrieved labels hold every one of them — and still refuses when only the
 * head, only the tail, or neither was retrieved. `QS. 2:255-260` names 255
 * through 260, interior included. The list comes from the grammar that declared
 * it (`addressesNamedBy`), never from splitting a dash at this site: a grammar
 * with no list-valued form names one address and its dash-joined compound
 * stays the opaque whole it was, unchanged for hadith. The retrieved labels are
 * the set's own ({@link knownCitationLabels}): a kitab label's embedded address
 * grounds only while one retrieved work claims it, and an address two works
 * print grounds to the work the draft names when its label is retrieved, else
 * refuses.
 * The candidate label itself is untouched, so the refusal reason, the reviewer
 * pre-gate's claim spans and the citation the user reads keep naming what the
 * draft named.
 */
export function validateCitations(
  answer: string,
  chunks: readonly Chunk[],
): { grounded: string[]; ungrounded: string[] } {
  const known = knownCitationLabels(chunks);
  const grounded = new Set<string>();
  const ungrounded: string[] = [];
  for (const span of citationSpansIn(answer)) {
    const accepted = groundingLabelsFor(span.label, known, answer.slice(0, span.start));
    if (accepted === null) {
      if (!ungrounded.includes(span.label)) ungrounded.push(span.label);
      continue;
    }
    // A citation that names a list of addresses cites every one of them, so
    // the provenance list names them all — never only the ones a literal read
    // of the text would find. `QS. 3:1-2` written over retrieved `QS. 3:1` and
    // `QS. 3:2` says `grounded: ["QS. 3:1", "QS. 3:2"]`, which is what makes the
    // trace's evidence agree with the frame and with the scorer on a range: the
    // tail address is never a literal substring of `QS. 3:1-2`, so a literal
    // read would score a required tail verse 0 while the frame path scores it 1.
    for (const label of accepted) grounded.add(label);
  }
  return { grounded: [...grounded], ungrounded };
}

/**
 * Record the citation-resolution mapping on the reviewer stage's trace sink.
 * The gate's comparison and this record read the same
 * {@link citationResolutionsIn}, so the trace never shows a resolution the gate
 * did not apply. A draft that writes no named-surah Quran address records
 * nothing; a draft that refuses still records the mapping before its refusal
 * event, so the reader sees what the gate resolved and what it did not.
 */
export function recordCitationResolutions(
  draft: string,
  run: Pick<RunContextService, "now" | "record">,
): void {
  const resolutions = citationResolutionsIn(draft);
  if (resolutions.length === 0) return;
  run.record({
    stage: "reviewer",
    kind: "citation_resolution",
    detail: {
      resolutions: resolutions.map((resolution) => ({
        written: resolution.written,
        labels: [...resolution.labels],
      })),
    },
    at: run.now(),
  });
}
