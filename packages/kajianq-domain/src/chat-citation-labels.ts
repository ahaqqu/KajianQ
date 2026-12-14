import type { Chunk } from "@app/rag-core";
import { addressesInsideLabel, isKitabAddress } from "./chat-citation-addresses";
import { normalizeCitationLabel } from "./chat-citation-normalize";

/**
 * The label side of the citation gate: the labels one chunk makes known, the
 * comparison-form set a retrieved batch makes known, and the works that claim
 * each address a printed label embeds.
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
 * The retrieved work that claims a comparison-form address, mapped to the
 * printed labels that carry it: `Jilid 1, Hal. 32` → `Al-Umm, Imam Syafi'i` →
 * the chunk label(s) printing that work's page.
 *
 * A key with **no** works is the bare kitab address: a printed label that is
 * the address itself makes the form a kitab address a draft may cite, but names
 * no work the gate could verify an attribution against.
 */
export type WorkClaims = ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>;

/** What a retrieved batch claims: the labels known without an attribution, and
 * the works behind each address a printed kitab label embeds. */
export interface CitationClaims {
  readonly known: ReadonlySet<string>;
  readonly workClaims: WorkClaims;
}

/**
 * The claims a retrieved set makes, read once for the gate, its label map and
 * the frame.
 *
 * A label is **known** only while one retrieved source claims it. Two chunks
 * from different works can print the same `Jilid N, Hal. M` — the address is the
 * one string they share — and a draft writing that address names no work:
 * grounding it would let one work's passage answer under the other's page. The
 * address is therefore not in `known`, and the gate refuses it like any address
 * no retrieved chunk carries. An address with exactly one claimant is known.
 *
 * The work is the label text the grammar read the address after
 * (`Al-Umm, Imam Syafi'i, `), never a second pattern. It is counted instead of
 * the whole label for a reason a printed page makes real: one page can hold two
 * chapters, so two labels of ONE work that differ only in the bab they name are
 * one claim, and the page still grounds. Claiming is counted by work, not by
 * occurrence either — the same work's page carried by two chunks is one claim.
 *
 * A work is identified by its **exact normalized prefix text**, and by nothing
 * else: a prefix that differs even in case is a second work, and the page it
 * shares is dropped. A bare `<Jilid N, Hal. M>` label claims itself, so an
 * address with no work text before it is known on its own — but only until a
 * work prefix claims the same address, at which point the address is ambiguous
 * and the bare label's own printed form is dropped with it.
 *
 * What the set cannot decide is the **work a draft itself names**: the draft's
 * attribution is free prose, and `chat-citation-work` reads it beside these
 * claims. A named claimant grounds the address to that work; a named work no
 * retrieved label carries refuses. The bab the draft writes is not compared —
 * the address a label carries is its volume and page, and the bab is
 * descriptive text after it.
 */
export function citationClaimsOf(chunks: readonly Chunk[]): CitationClaims {
  const claims = new Map<string, Set<string>>();
  const workClaims = new Map<string, Map<string, readonly string[]>>();
  const claim = (label: string, source: string) => {
    const sources = claims.get(label) ?? new Set<string>();
    sources.add(source);
    claims.set(label, sources);
  };
  const claimWork = (address: string, work: string, label: string) => {
    const byWork = new Map(workClaims.get(address) ?? []);
    const carrying = byWork.get(work) ?? [];
    if (!carrying.includes(label)) byWork.set(work, [...carrying, label]);
    workClaims.set(address, byWork);
  };
  for (const chunk of chunks) {
    for (const source of sourceCitationLabelsOf(chunk)) {
      const knownSource = normalizeCitationLabel(source);
      if (knownSource === "") continue;
      claim(knownSource, knownSource);
      const embedded = addressesInsideLabel(source);
      if (embedded.length === 0) {
        // A kitab label that is the bare address names no work, but it is still
        // the form a draft may attribute — the gate needs to know the address
        // is one before it can refuse the attribution.
        if (isKitabAddress(knownSource) && !workClaims.has(knownSource)) {
          workClaims.set(knownSource, new Map());
        }
        continue;
      }
      for (const { address, prefix } of embedded) {
        const knownAddress = normalizeCitationLabel(address);
        if (knownAddress === "" || knownAddress === knownSource) continue;
        const work = normalizeCitationLabel(prefix);
        // A label with no work text before its address claims the address as
        // itself, so two such labels stay two claims rather than collapsing.
        claim(knownAddress, work || knownSource);
        if (work !== "") claimWork(knownAddress, work, knownSource);
        else if (!workClaims.has(knownAddress)) workClaims.set(knownAddress, new Map());
      }
    }
  }
  const known = new Set<string>();
  for (const [label, sources] of claims) {
    if (sources.size === 1) known.add(label);
  }
  return { known, workClaims };
}

/**
 * The comparison-form labels a retrieved set makes known, with any address that
 * names no single work left out — the set half of {@link citationClaimsOf}.
 */
export function knownCitationLabels(chunks: readonly Chunk[]): Set<string> {
  return new Set(citationClaimsOf(chunks).known);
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
