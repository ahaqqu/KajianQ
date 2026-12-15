import type { ChatCitation } from "@app/contracts";
import { citationSpansIn } from "../chat-citation-normalize";

/**
 * The citations frame the server derives for these grounded passages: one
 * occurrence per citation span the grammar scan finds, at the span's own range.
 *
 * A display test that wants the server's frame reads it from the same scan
 * production derives it from. Building a range by searching the label in the
 * answer tests a shape the server never emits — the scan reads through markdown,
 * so a wrapped address is a different range than its literal substring — and the
 * test would pass while the client drops every chip the wire actually carries.
 * A citation whose label no span names has no occurrence, as a frame the server
 * could not emit.
 */
export function citationFrameOf(
  answer: string,
  citations: readonly ChatCitation[],
): {
  citations: readonly ChatCitation[];
  occurrences: { label: string; carrier: string; start: number; end: number }[];
} {
  const byLabel = new Map(citations.map((row) => [row.label, row]));
  const occurrences = citationSpansIn(answer).flatMap((span) => {
    const row = byLabel.get(span.label);
    return row === undefined
      ? []
      : [{ label: row.label, carrier: row.carrier, start: span.start, end: span.end }];
  });
  return { citations, occurrences };
}
