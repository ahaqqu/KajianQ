/**
 * The pre-gate's two read-outs of a draft answer, both decided by the citation
 * grammar and the gate's own comparison form — which is why they sit in the
 * citation family rather than beside the decision-model call: the **claim span** a
 * citation sits in, and the **passages** every retrieved label carries.
 *
 * The split from `chat-reviewer-pregate` is for the file-size cap, not a new seam:
 * the module is internal to the domain pack, the pre-gate is its only caller, and
 * both functions read the citation scan `chat-citation-validator` owns.
 */
import type { Chunk } from "@app/rag-core";
import {
  citationLabelsOf,
  citationSpansIn,
  groundingLabelsFor,
  normalizeCitationLabel,
} from "./chat-citation-validator";

/**
 * The draft's claim spans: sentences and lines, with every citation span
 * masked out before the split so a citation's own punctuation (`QS. 2:255`)
 * can never cut its claim in half. The spans partition the draft (their union
 * is the text), so a citation the deterministic validator grounded is always
 * inside exactly one of them.
 */
function claimSpansIn(text: string): string[] {
  const masked = text.split("");
  for (const citation of citationSpansIn(text)) {
    for (let i = citation.start; i < citation.end; i += 1) masked[i] = "x";
  }
  const boundaries = /[.!?…]+\s+|\n+/g;
  const spans: string[] = [];
  let start = 0;
  for (const match of masked.join("").matchAll(boundaries)) {
    const end = (match.index ?? 0) + match[0].length;
    spans.push(text.slice(start, end));
    start = end;
  }
  spans.push(text.slice(start));
  return spans.map((span) => span.trim()).filter((span) => span !== "");
}

/**
 * The claim span a citation sits in: the span whose **own** citation labels
 * include it. Compared label against label, so the lookup never rests on the
 * citation comparison form preserving containment — a property of a spelling rule
 * rather than of this read, and one a fold of the collection name has to earn at
 * every position it rewrites.
 */
export function claimForCitation(
  spans: readonly string[],
  normalizedLabel: string,
): string | undefined {
  return spans.find((span) =>
    citationSpansIn(span).some((citation) => citation.label === normalizedLabel),
  );
}

/**
 * Every citation of a draft with the claim span it sits in — the pre-gate's items
 * before their passages are joined. A citation whose claim no span matches (the
 * span partition is the draft's own sentences, so this is the degenerate case, not
 * the ordinary one) is claimed by the whole draft: the vendor judges it against the
 * widest honest reading of what the answer asserted rather than against nothing.
 */
export function citationClaimsIn(draft: string): readonly { label: string; claim: string }[] {
  const spans = claimSpansIn(draft);
  return citationSpansIn(draft).map((citation) => ({
    label: citation.label,
    claim: claimForCitation(spans, citation.label) ?? draft.trim(),
  }));
}

/**
 * Retrieved label → the retrieved passages that carry it (in chunk order). Keyed
 * by the **retrieved** label, which is the comparison form the gate grounds
 * against; a citation's own written form reaches its entries through
 * {@link passagesForCitation}, never by being looked up as written.
 */
export function passagesByCitation(chunks: readonly Chunk[]): Map<string, string[]> {
  const byLabel = new Map<string, string[]>();
  for (const chunk of chunks) {
    for (const raw of citationLabelsOf(chunk)) {
      const label = normalizeCitationLabel(raw);
      if (label === "") continue;
      const passages = byLabel.get(label) ?? [];
      if (!passages.includes(chunk.text)) passages.push(chunk.text);
      byLabel.set(label, passages);
    }
  }
  return byLabel;
}

/**
 * Every passage one **citation's** label stands on, read through the gate's own
 * grounding rule ({@link groundingLabelsFor}) — the rule that accepted the
 * citation, so the pre-gate judges the claim against exactly the text the gate
 * attested.
 *
 * A label is not always one retrieved label. A citation that **declares a list of
 * addresses** — the Quran range, of any width (ADR-0049) — stands on the passage
 * of every address it names, in the order the grammar names them, each address's
 * passages in context order; a label grounded by the extension rule stands on the
 * passage of the label it extends. The union is returned as one flat list because
 * every reader asks the same question — what text does this citation stand on? —
 * so **a range straddling several passages is one passage block**: the vendor
 * judges the claim against every address the gate grounded, never the head alone.
 *
 * `[]` is the one other state, and it means "nothing retrieved grounds this
 * label" — no text to attest the claim against. It is not support, and the
 * pre-gate refuses to screen it (`unattestedLabels`).
 */
export function passagesForCitation(
  label: string,
  byLabel: ReadonlyMap<string, readonly string[]>,
): string[] {
  const accepted = groundingLabelsFor(label, new Set(byLabel.keys()));
  if (accepted === null) return [];
  const passages: string[] = [];
  for (const acceptedLabel of accepted) {
    for (const passage of byLabel.get(acceptedLabel) ?? []) {
      if (!passages.includes(passage)) passages.push(passage);
    }
  }
  return passages;
}
