import fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import type { Chunk } from "@app/rag-core";
import { citationClaimsOf } from "./chat-citation-labels";
import { citedWorkAt, workTextsOf, type CitedWork, type WorkText } from "./chat-citation-work";
import { formatKitabCitation } from "./kitab-source";

/**
 * The draft-side work attribution: only the text immediately before a claimed
 * address counts, and only when it ends with a work text in the label's own
 * order. The vocabulary is the retrieved labels' prefixes plus the corpus
 * registry the ingester prints them from.
 */

const AL_UMM = formatKitabCitation({ workId: "al-umm", volume: 1, page: 32, bab: "الوضوء" });
const MUDAWWANA = formatKitabCitation({
  workId: "mudawwana",
  volume: 1,
  page: 32,
  bab: "الوضوء",
});
const ADDRESS = "Jilid 1, Hal. 32";
const AL_UMM_WORK = "Al-Umm, Imam Syafi'i";
const MUDAWWANA_WORK = "Al-Mudawwana, Imam Sahnun";

function chunk(label: string): Chunk {
  return { id: `c-${label}`, text: "evidence", metadata: { citation: label } };
}

function workTexts(...labels: readonly string[]): readonly WorkText[] {
  return workTextsOf(citationClaimsOf(labels.map(chunk)).workClaims);
}

/** Read the attribution starting at the address the draft writes. */
function read(draft: string, ...labels: readonly string[]): CitedWork {
  const start = draft.lastIndexOf(ADDRESS);
  if (start < 0) throw new Error(`draft has no address: ${draft}`);
  return citedWorkAt(draft, start, workTexts(...labels));
}

describe("citedWorkAt — the work a draft writes before an address", () => {
  it("names the work whose printed prefix immediately precedes the address", () => {
    expect(read(`Menurut ${AL_UMM}`, AL_UMM)).toEqual({ kind: "named", work: AL_UMM_WORK });
    expect(read(`Menurut ${MUDAWWANA}`, MUDAWWANA)).toEqual({
      kind: "named",
      work: MUDAWWANA_WORK,
    });
  });

  it("names the work when prose precedes it, because the work text is the suffix", () => {
    expect(read(`Imam Syafi'i menyebutkan dalam kitabnya ${AL_UMM}`, AL_UMM)).toEqual({
      kind: "named",
      work: AL_UMM_WORK,
    });
    // A parenthesised citation is the same read: the `(` is not part of the work.
    expect(read(`Lihat (${AL_UMM})`, AL_UMM)).toEqual({ kind: "named", work: AL_UMM_WORK });
    // Markdown emphasis the comparison form drops is not part of the work either.
    expect(read(`Lihat **${AL_UMM}**`, AL_UMM)).toEqual({ kind: "named", work: AL_UMM_WORK });
  });

  it("names a work the retrieval does not carry, from the corpus registry the label prints", () => {
    // Al-Umm retrieved; the draft names al-Mudawwana instead. The registry is what
    // makes the name readable, so the gate can refuse the contradiction.
    expect(read(`Menurut ${MUDAWWANA}`, AL_UMM)).toEqual({
      kind: "named",
      work: MUDAWWANA_WORK,
    });
    // The title alone and the author alone name the same work the prefix does.
    expect(read("Menurut Al-Mudawwana, Jilid 1, Hal. 32", AL_UMM)).toEqual({
      kind: "named",
      work: MUDAWWANA_WORK,
    });
    expect(read("Menurut Imam Sahnun, Jilid 1, Hal. 32", AL_UMM)).toEqual({
      kind: "named",
      work: MUDAWWANA_WORK,
    });
  });

  it("does not read a work named away from the address", () => {
    // The work named in the previous sentence is not this address's attribution.
    expect(read(`Al-Mudawwana adalah kitab Maliki. Menurut Jilid 1, Hal. 32`, AL_UMM)).toEqual({
      kind: "none",
    });
    // A name after the address does not attribute it.
    expect(citedWorkAt(`${ADDRESS} menurut ${AL_UMM}`, 0, workTexts(AL_UMM))).toEqual({
      kind: "none",
    });
  });

  it("does not read a bare address as a name", () => {
    expect(read("Menurut Jilid 1, Hal. 32", AL_UMM)).toEqual({ kind: "none" });
    expect(read("Lihat (Jilid 1, Hal. 32)", AL_UMM)).toEqual({ kind: "none" });
    // The address at the very start has no prefix at all.
    expect(citedWorkAt(ADDRESS, 0, workTexts(AL_UMM))).toEqual({ kind: "none" });
  });

  it("reports a work-shaped prefix no vocabulary text matches as unrecognised, never a guess", () => {
    expect(read("Menurut Kitab Fulan, Imam Fulan, Jilid 1, Hal. 32", AL_UMM)).toEqual({
      kind: "unrecognised",
    });
    // Prose in front of the name does not turn a sentence into a work form.
    expect(read("Sebagaimana disebutkan dalam kitab tersebut, Jilid 1, Hal. 32", AL_UMM)).toEqual({
      kind: "none",
    });
  });

  it("does not read a work glued to a preceding word", () => {
    expect(read(`bukanAl-Umm, Jilid 1, Hal. 32`, AL_UMM)).toEqual({ kind: "none" });
  });

  it("reads a claimant's prefix carried by a hand label too, not only the registry's spelling", () => {
    // A chunk whose label spells the work in a form the registry does not carry:
    // the retrieved prefix is the vocabulary, so the draft that copies it grounds.
    const hand = "Kitab al-Umm, al-Syafi'i, Jilid 1, Hal. 32";
    expect(read("Menurut Kitab al-Umm, al-Syafi'i, Jilid 1, Hal. 32", hand)).toEqual({
      kind: "named",
      work: "Kitab al-Umm, al-Syafi'i",
    });
  });

  it("keeps the read linear and bounded: a long lead-in is truncated, not scanned whole", () => {
    // The window exists so a paragraph of prose cannot be searched for a title.
    // A name beyond the window is not read; the same name inside it is.
    const inside = `${"kata ".repeat(60)}${AL_UMM}`;
    expect(read(inside, AL_UMM)).toEqual({ kind: "named", work: AL_UMM_WORK });
    const beyond = `${AL_UMM}, ${"kata ".repeat(60)}${ADDRESS}`;
    expect(read(beyond, AL_UMM)).toEqual({ kind: "none" });
  });
});

describe("citedWorkAt — the suffix law, over generated prose", () => {
  it("always reads a work prefix that immediately follows any boundary-safe prose", () => {
    const texts = workTexts(AL_UMM, MUDAWWANA);
    const property = fc.property(
      fc.constantFrom(...texts),
      // No sentence boundary, so the whole lead-in stays inside the read window.
      fc
        .array(fc.constantFrom("a", "b", "i", "u", " ", "(", ",", "-", "x"), { maxLength: 40 })
        .map((parts) => parts.join("")),
      (entry, lead) => {
        const draft = `${lead} ${entry.text}, ${ADDRESS}`;
        const start = draft.length - ADDRESS.length;
        expect(citedWorkAt(draft, start, texts)).toEqual({
          kind: "named",
          work: entry.work,
        });
      },
    );
    expect(fc.assert(property, { numRuns: 300 })).toBeUndefined();
  });
});
