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
  knownCitationLabels,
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
 * Known label → the retrieved passages that carry it (in chunk order). Keyed by
 * the gate's own known labels ({@link knownCitationLabels}), which is the
 * comparison form it grounds against: a kitab label's embedded address maps to
 * the passage it prints, and an address more than one label claims has no entry
 * at all. A citation's own written form reaches its entries through
 * {@link passagesForCitation}, never by being looked up as written.
 */
export function passagesByCitation(chunks: readonly Chunk[]): Map<string, string[]> {
  const known = knownCitationLabels(chunks);
  const byLabel = new Map<string, string[]>();
  for (const chunk of chunks) {
    for (const raw of citationLabelsOf(chunk)) {
      const label = normalizeCitationLabel(raw);
      if (label === "" || !known.has(label)) continue;
      const passages = byLabel.get(label) ?? [];
      if (!passages.includes(chunk.text)) passages.push(chunk.text);
      byLabel.set(label, passages);
    }
  }
  return byLabel;
}

/**
 * One passage a citation stands on: the retrieved text and the address it was
 * retrieved under. The address rides with the text so the request names which
 * declared address contributed which passage — a range's tail is a passage of
 * its own, never an anonymous segment of a joined block.
 */
export type CitedPassage = { address: string; text: string };

/**
 * Every passage one **citation's** label stands on, each with its address, read
 * through the gate's own grounding rule ({@link groundingLabelsFor}) — the rule
 * that accepted the citation, so the pre-gate judges the claim against exactly
 * the text the gate attested.
 *
 * A label is not always one retrieved label. A citation that **declares a list of
 * addresses** — the Quran range, of any width (ADR-0049) — stands on the passage
 * of every address it names, in the order the grammar names them, each address's
 * passages in context order; a label grounded by the extension rule stands on the
 * passage of the label it extends. Each entry keeps the address it came from, so
 * the judgment weighs the text of every declared address on its own.
 *
 * `[]` is the one other state, and it means "the citation cannot be attested as
 * written": a declared address carries no usable text, so nothing grounds the
 * claim as stated. It is not support, and the pre-gate refuses to screen it
 * (`unattestedLabels`). A passage whose text is blank counts as absent — the
 * label is grounded by the gate's comparison form, but a screen shown some
 * addresses while silently dropping others would be attesting text it never
 * weighed.
 */
export function passagesForCitation(
  label: string,
  byLabel: ReadonlyMap<string, readonly string[]>,
): CitedPassage[] {
  const accepted = groundingLabelsFor(label, new Set(byLabel.keys()));
  if (accepted === null) return [];
  const passages: CitedPassage[] = [];
  for (const address of accepted) {
    const texts = (byLabel.get(address) ?? []).filter((text) => text.trim() !== "");
    // The citation stands on every address it declares: one address with no
    // usable text leaves it unattested as a whole, and screening the survivors
    // would record a partial judgment as a full one.
    if (texts.length === 0) return [];
    for (const text of texts) {
      if (passages.some((passage) => passage.address === address && passage.text === text)) {
        continue;
      }
      passages.push({ address, text });
    }
  }
  return passages;
}
