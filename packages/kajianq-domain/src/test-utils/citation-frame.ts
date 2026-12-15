import type { ChatCitation, ChatCitationOccurrence } from "@app/contracts";
import { groundingLabelsFor } from "../chat-citation-grounding";
import { citationSpansIn } from "../chat-citation-normalize";

/**
 * A retrieved passage as the server's frame sees it: the chunk's **known
 * label** — the label the gate resolves a citation span against — and the
 * display payload the frame would ship for that passage.
 */
export type GroundedPassage = {
  /**
   * The chunk's normalized citation label. A kitab passage's known label is the
   * printed label the work precedes its address with (`Al-Umm, Imam Syafi'i,
   * Jilid 1, Hal. 42`), not the address the answer writes after it; that
   * difference is what the work resolution reads.
   */
  readonly knownLabel: string;
  /**
   * The payload. Its `label` is not the frame's: the server ships the first
   * occurrence's span label, which this helper derives.
   */
  readonly citation: ChatCitation;
};

/**
 * The citations frame the server derives for these grounded passages: one
 * occurrence per span the citation scan grounds, at the span's own range, and
 * one payload per carrier.
 *
 * Resolution runs through the producer's own functions (`citationSpansIn` and
 * {@link groundingLabelsFor}), so a display test cannot build a frame the
 * server would not emit: a kitab span grounds to the work its preceding prose
 * names, a Quran range grounds to every address it declares, and a span no
 * known label grounds gets no occurrence. A passage whose known label grounds
 * no span ships no payload — the server's two lists are the grounded
 * intersection, not the retrieved set.
 *
 * The caller supplies the chunk's known label, never a wire
 * `citations[].label`: that one is already the occurrence's span label, and
 * passing it back here would resolve the wrong work or none.
 */
export function citationFrameOf(
  answer: string,
  passages: readonly GroundedPassage[],
): { citations: ChatCitation[]; occurrences: ChatCitationOccurrence[] } {
  // First payload per known label wins, as the server's chunk map does.
  const byKnown = new Map<string, ChatCitation>();
  for (const passage of passages) {
    if (!byKnown.has(passage.knownLabel)) byKnown.set(passage.knownLabel, passage.citation);
  }
  const known = new Set(byKnown.keys());
  const occurrences: ChatCitationOccurrence[] = [];
  const citations: ChatCitation[] = [];
  for (const span of citationSpansIn(answer)) {
    const labels = groundingLabelsFor(span.label, known, answer.slice(0, span.start));
    if (labels === null) continue;
    const row = labels
      .map((label) => byKnown.get(label))
      .find((candidate): candidate is ChatCitation => candidate !== undefined);
    if (row === undefined) continue;
    occurrences.push({
      label: span.label,
      carrier: row.carrier,
      start: span.start,
      end: span.end,
    });
    if (!citations.some((citation) => citation.carrier === row.carrier)) {
      citations.push({ ...row, label: span.label });
    }
  }
  return { citations, occurrences };
}
