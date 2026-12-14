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
  citationClaimsOf,
  citationSpansIn,
  groundingEvidenceFor,
  knownLabelsByChunk,
  workTextsOf,
  type CitationAttribution,
} from "./chat-citation-validator";
import { citedWorkAt } from "./chat-citation-work";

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
 * before their passages are joined — and the span's start offset, which is what
 * the draft's own work attribution is read from. A citation whose claim no span
 * matches (the span partition is the draft's own sentences, so this is the
 * degenerate case, not the ordinary one) is claimed by the whole draft: the
 * vendor judges it against the widest honest reading of what the answer asserted
 * rather than against nothing.
 */
export function citationClaimsIn(
  draft: string,
): readonly { label: string; claim: string; start: number }[] {
  const spans = claimSpansIn(draft);
  return citationSpansIn(draft).map((citation) => ({
    label: citation.label,
    claim: claimForCitation(spans, citation.label) ?? draft.trim(),
    start: citation.start,
  }));
}

/**
 * Known label → the retrieved passages that carry it (in chunk order). Keyed by
 * the gate's own known labels, read through {@link knownLabelsByChunk} — the one
 * owner of which labels those are: a kitab label's embedded address maps to the
 * passage it prints, and an address more than one work claims has no entry at
 * all. A citation's own written form reaches its entries through
 * {@link passagesForCitation}, never by being looked up as written.
 */
export function passagesByCitation(chunks: readonly Chunk[]): Map<string, string[]> {
  const byLabel = new Map<string, string[]>();
  for (const [label, carrying] of knownLabelsByChunk(chunks)) {
    const passages: string[] = [];
    for (const chunk of carrying) {
      if (!passages.includes(chunk.text)) passages.push(chunk.text);
    }
    byLabel.set(label, passages);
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
 * through the gate's own grounding decision ({@link groundingEvidenceFor}) — the
 * rule that accepted the citation, so the pre-gate judges the claim against
 * exactly the text the gate attested.
 *
 * A label is not always one retrieved label. A citation that **declares a list of
 * addresses** — the Quran range, of any width (ADR-0049) — stands on the passage
 * of every address it names, in the order the grammar names them, each address's
 * passages in context order; a label grounded by the extension rule stands on the
 * passage of the label it extends. A kitab address the draft attributes to one of
 * its claimant works stands on that work's printed label, never the other
 * claimant's. Each entry keeps the address it came from, so the judgment weighs
 * the text of every declared address on its own.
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
  attribution?: CitationAttribution,
): CitedPassage[] {
  const accepted = groundingEvidenceFor(label, new Set(byLabel.keys()), attribution);
  if (accepted === null) return [];
  const passages: CitedPassage[] = [];
  for (const entry of accepted) {
    const texts = entry.carriers.flatMap((carrier) =>
      (byLabel.get(carrier) ?? []).filter((text) => text.trim() !== ""),
    );
    // The citation stands on every address it declares: one address with no
    // usable text leaves it unattested as a whole, and screening the survivors
    // would record a partial judgment as a full one.
    if (texts.length === 0) return [];
    for (const text of texts) {
      if (passages.some((passage) => passage.address === entry.label && passage.text === text)) {
        continue;
      }
      passages.push({ address: entry.label, text });
    }
  }
  return passages;
}

/**
 * Every citation of a draft with the claim span it sits in and the passages it
 * stands on — the pre-gate's items in draft order, read in one pass through the
 * gate's attribution rule.
 *
 * The draft's own work name is read here, beside the retrieved claims, so a
 * kitab citation the draft attributes to one of its claimant works is screened
 * against **that work's** passage. A bare address two works claim, or a citation
 * naming a work no retrieved label carries, has no passage set and is reported
 * as unattested — the pre-gate escalates rather than screening an attribution it
 * cannot attest.
 */
export function citationPassagesIn(
  draft: string,
  chunks: readonly Chunk[],
): readonly { label: string; claim: string; passages: CitedPassage[] }[] {
  const claims = citationClaimsIn(draft);
  if (claims.length === 0) return [];
  const { workClaims } = citationClaimsOf(chunks);
  const workTexts = workTextsOf(workClaims);
  const byLabel = passagesByCitation(chunks);
  return claims.map((citation) => ({
    label: citation.label,
    claim: citation.claim,
    passages: passagesForCitation(citation.label, byLabel, {
      cited: citedWorkAt(draft, citation.start, workTexts),
      workClaims,
    }),
  }));
}
