import type { Chunk } from "@app/rag-core";
import { addressesInsideLabel } from "./chat-citation-addresses";
import { normalizeCitationLabel } from "./chat-citation-normalize";

/**
 * The label side of the citation gate: the labels one chunk makes known, and the
 * comparison-form set a retrieved batch makes known.
 *
 * A printed label is what a reader turns to; the comparison form is the string
 * the citation grammar scans a draft for. For Quran and hadith the two are the
 * same — their labels begin with the address grammar — while a kitab label is
 * `<Work>, <Author>, Jilid N, Hal. M, Bab …`, and the grammar reads the address
 * inside it. This module carries that difference so the gate compares labels a
 * draft can have written, not only the printed string.
 *
 * Split out from `chat-citation-validator` for the file-size cap, on the same
 * terms as the rest of the citation family: internal to the domain pack, its
 * public surface re-exported through `chat-citation-validator`.
 */

/**
 * The citation labels a chunk carries in its metadata, before the address the
 * grammar reads inside one is added. This is the **source** a derived address is
 * claimed by: the printed label is what a reader is shown, and what
 * {@link knownCitationLabels} counts to decide whether an address names one
 * work or several.
 */
function sourceCitationLabelsOf(chunk: Chunk): string[] {
  const meta = (chunk.metadata ?? {}) as Record<string, unknown>;
  const citation = meta["citation"];
  if (typeof citation === "string" && citation.trim() !== "") return [citation.trim()];
  if (Array.isArray(citation)) {
    return citation.filter((c): c is string => typeof c === "string" && c.trim() !== "");
  }
  return [];
}

/**
 * Every label a chunk makes known to the gate: the citation labels it carries,
 * plus every address the citation grammar reads inside a label that is not
 * itself an address.
 *
 * A kitab chunk prints `<Work>, <Author>, Jilid N, Hal. M, Bab …`, and the
 * grammar reads only `Jilid N, Hal. M` — the work and author precede the address
 * by design, so a draft told to copy the label writes a span the printed label
 * never equals. Carrying the address beside the label is what makes the citation
 * the ingester prints groundable instead of refused.
 *
 * A label that **begins** with a grammar contributes only itself: a Quran or
 * hadith label's comparison form is already its address, so no second, narrower
 * spelling is added for it to ground on. A chunk on its own cannot say whether
 * an embedded address names one work or several; {@link knownCitationLabels} is
 * the set-level read that decides, and the gate compares against its set.
 */
export function citationLabelsOf(chunk: Chunk): string[] {
  const labels = sourceCitationLabelsOf(chunk).flatMap((label) => {
    const addresses = addressesInsideLabel(label).map((found) => found.address);
    return addresses.length === 0 ? [label] : [label, ...addresses];
  });
  return [...new Set(labels)];
}

/**
 * The comparison-form labels a retrieved set makes known, with any address that
 * names no single work left out.
 *
 * A label is known only while **one** retrieved work claims it. Two chunks from
 * different works can print the same `Jilid N, Hal. M` — the address is the one
 * string they share — and a draft writing that address names neither work:
 * grounding it would let one work's passage answer under the other's page. The
 * address is therefore not in the set, and the gate refuses it like any address
 * no retrieved chunk carries.
 *
 * The work is the label text the grammar read the address after
 * (`Al-Umm, Imam Syafi'i, `), never a second pattern. It is counted instead of
 * the whole label for a reason a printed page makes real: one page can hold two
 * chapters, so two labels of ONE work that differ only in the bab they name are
 * one claim, and the page still grounds. Claiming is counted by work, not by
 * occurrence either — the same work's page carried by two chunks is one claim.
 *
 * For this count a claim is the **exact normalized prefix text**, and nothing
 * else: a prefix that differs even in case is a second claim, and the page it
 * shares is dropped. A bare `<Jilid N, Hal. M>` label claims itself, so an
 * address with no work text before it is known on its own — but only until a
 * work prefix claims the same address, at which point the address is ambiguous
 * and the bare label's own printed form is dropped with it.
 *
 * **This set decides the bare address; the gate reads the work.** An address
 * two retrieved works claim is not known, so a bare draft refuses it. A draft
 * that names a work grounds through that work's own printed label, resolved
 * from the draft's token against the registry; a token that resolves to nothing,
 * or to more than one work, refuses. The bab a draft writes is not compared.
 */
export function knownCitationLabels(chunks: readonly Chunk[]): Set<string> {
  const claims = new Map<string, Set<string>>();
  const claim = (label: string, source: string) => {
    const sources = claims.get(label) ?? new Set<string>();
    sources.add(source);
    claims.set(label, sources);
  };
  for (const chunk of chunks) {
    for (const source of sourceCitationLabelsOf(chunk)) {
      const knownSource = normalizeCitationLabel(source);
      if (knownSource === "") continue;
      claim(knownSource, knownSource);
      for (const { address, prefix } of addressesInsideLabel(source)) {
        const knownAddress = normalizeCitationLabel(address);
        if (knownAddress === "" || knownAddress === knownSource) continue;
        // A label with no work text before its address claims the address as
        // itself, so two such labels stay two claims rather than collapsing.
        claim(knownAddress, normalizeCitationLabel(prefix) || knownSource);
      }
    }
  }
  const known = new Set<string>();
  for (const [label, sources] of claims) {
    if (sources.size === 1) known.add(label);
  }
  return known;
}

/**
 * The known labels of a retrieved set, each mapped to the chunks carrying it in
 * retrieval order — the **one** owner of the rule that only a known label may
 * back a consumer's row.
 *
 * {@link knownCitationLabels} decides which labels are known; this reads that
 * set the way every consumer needs it, because a consumer holding the chunks
 * needs the chunk behind a label, or its text — not the label alone. A label
 * the set left out resolves to nothing here rather than to the chunk that
 * happens to print it, so the two consumers of this map cannot disagree about
 * an address the gate refuses — reading {@link citationLabelsOf} directly and
 * filtering is how that rule gets a second, divergent copy.
 */
export function knownLabelsByChunk<T extends Chunk>(chunks: readonly T[]): Map<string, T[]> {
  const known = knownCitationLabels(chunks);
  const byLabel = new Map<string, T[]>();
  for (const chunk of chunks) {
    for (const label of citationLabelsOf(chunk)) {
      const normalized = normalizeCitationLabel(label);
      if (normalized === "" || !known.has(normalized)) continue;
      const carrying = byLabel.get(normalized) ?? [];
      if (!carrying.includes(chunk)) carrying.push(chunk);
      byLabel.set(normalized, carrying);
    }
  }
  return byLabel;
}
