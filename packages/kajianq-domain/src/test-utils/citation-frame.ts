import type { ChatCitation, ChatCitationOccurrence } from "@app/contracts";
import type { Chunk } from "@app/rag-core";
import { groundingLabelsFor } from "../chat-citation-grounding";
import { knownLabelsByChunk } from "../chat-citation-labels";
import { citationSpansIn } from "../chat-citation-normalize";

/**
 * A retrieved passage as the server's frame sees it: the chunk the retrieval
 * returned, and the display payload the frame ships for that chunk.
 */
export type GroundedPassage = {
  /**
   * The retrieved chunk. Its citation metadata is the **only** label input: the
   * helper derives every label the chunk makes known through the producer, so a
   * kitab chunk's printed label and the address inside it are both known without
   * the caller naming either.
   */
  readonly chunk: Chunk;
  /**
   * The payload the frame ships for this chunk, without the identity the frame
   * derives: the label is the grounded span as the answer wrote it, and the
   * carrier is the chunk's id.
   */
  readonly citation: Omit<ChatCitation, "label" | "carrier">;
};

/** One known label's carrier and payload, as the server's grounded map holds them. */
type GroundedRow = {
  readonly carrier: string;
  readonly payload: Omit<ChatCitation, "label" | "carrier">;
};

/**
 * The citations frame the server derives for these retrieved passages: one
 * occurrence per grounded span at the span's own range, and one payload per
 * carrier.
 *
 * The labels are the chunk's, never a caller-named string: `knownLabelsByChunk`
 * over the passages' chunks decides the known set exactly as the server's frame
 * does — a kitab chunk's printed label and the address inside it are both known,
 * while an address two retrieved works print is known to neither — and
 * `citationSpansIn` plus {@link groundingLabelsFor} decide each span, so a kitab
 * span grounds to the work its preceding prose names, a Quran range grounds to
 * every address it declares, and a span no known label grounds gets no
 * occurrence. A chunk whose labels ground no span ships no payload: the server's
 * two lists are the grounded intersection, not the retrieved set.
 *
 * The display payload is the one input the helper cannot derive: the frame ships
 * the chunk's display row (its `textAr`, title, grade and transmission evidence),
 * which the retrieval chunk does not hold. The caller supplies that payload; the
 * helper supplies the label and the carrier.
 */
export function citationFrameOf(
  answer: string,
  passages: readonly GroundedPassage[],
): { citations: ChatCitation[]; occurrences: ChatCitationOccurrence[] } {
  // First payload per carrier wins, as the server's chunk map does.
  const payloadByChunk = new Map<string, GroundedPassage["citation"]>();
  for (const passage of passages) {
    if (!payloadByChunk.has(passage.chunk.id)) {
      payloadByChunk.set(passage.chunk.id, passage.citation);
    }
  }
  // The gate's own known-label map, so a kitab label's embedded address backs its
  // row; an address two works print is not a key, and the gate resolves it to the
  // named work's printed label instead.
  const rows = new Map<string, GroundedRow>();
  for (const [label, carrying] of knownLabelsByChunk(passages.map((passage) => passage.chunk))) {
    const first = carrying[0];
    const payload = first === undefined ? undefined : payloadByChunk.get(first.id);
    if (first !== undefined && payload !== undefined) {
      rows.set(label, { carrier: first.id, payload });
    }
  }
  const known = new Set(rows.keys());
  const occurrences: ChatCitationOccurrence[] = [];
  const citations: ChatCitation[] = [];
  for (const span of citationSpansIn(answer)) {
    const labels = groundingLabelsFor(span.label, known, answer.slice(0, span.start));
    if (labels === null) continue;
    const row = labels
      .map((label) => rows.get(label))
      .find((candidate): candidate is GroundedRow => candidate !== undefined);
    if (row === undefined) continue;
    occurrences.push({
      label: span.label,
      carrier: row.carrier,
      start: span.start,
      end: span.end,
    });
    if (!citations.some((citation) => citation.carrier === row.carrier)) {
      citations.push({ ...row.payload, label: span.label, carrier: row.carrier });
    }
  }
  return { citations, occurrences };
}
