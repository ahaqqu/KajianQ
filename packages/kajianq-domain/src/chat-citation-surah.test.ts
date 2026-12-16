import { describe, expect, it } from "vite-plus/test";
import type { Chunk } from "@app/rag-core";
import {
  citationResolutionsIn,
  groundingLabelsFor,
  knownCitationLabels,
  validateCitations,
} from "./chat-citation-validator";
import { ayahMetadata, formatQuranCitation } from "./quran-source";

/**
 * A Quran citation whose surah is written by name is the same stored address as
 * its numeric label when the reviewed name table carries the name. The gate must
 * ground it against the retrieved numeric label and refuse it when that label is
 * not retrieved; the resolution record must name every mapping the gate applied.
 * Chunks are built through the Quran producer's own metadata writer, so the test
 * never hand-writes a label shape the corpus does not write.
 */

function quranChunk(surah: number, ayah: number): Chunk {
  return {
    id: `c-${surah}:${ayah}`,
    text: "evidence",
    metadata: ayahMetadata({ surah, ayah, textAr: "evidence", textId: "" }),
  };
}

function corpusLabel(surah: number, ayah: number): string {
  return formatQuranCitation({ sourceType: "quran", surah, ayah });
}

const SPELLINGS: ReadonlyArray<readonly [string, number, number]> = [
  ["QS. al-Baqarah:286", 2, 286],
  ["QS. Albaqarah:284", 2, 284],
  ["QS. AL-BAQARAH:285", 2, 285],
  ["QS. al-baqarah:286", 2, 286],
  ["QS. Ali'Imran:190", 3, 190],
  ["QS. Ali-Imran:190", 3, 190],
  ["QS. AliImran:190", 3, 190],
  ["QS. An-Nas:1", 114, 1],
  ["QS. Annas:1", 114, 1],
  ["QS. Nas:1", 114, 1],
  ["QS. Ta-Ha:20", 20, 20],
  ["QS. Taha:20", 20, 20],
  ["QS. Thaha:20", 20, 20],
  ["QS. Al-Ma'idah:3", 5, 3],
  ["QS. Almaidah:3", 5, 3],
  ["QS. An-Nisa:1", 4, 1],
  ["QS. Annisa:1", 4, 1],
  ["QS. 'Abasa:1", 80, 1],
];

describe("named-surah citation resolution", () => {
  for (const [written, surah, ayah] of SPELLINGS) {
    it(`grounds ${written} as ${corpusLabel(surah, ayah)} when that numeric label is retrieved`, () => {
      expect(validateCitations(`Lihat ${written} …`, [quranChunk(surah, ayah)])).toEqual({
        grounded: [corpusLabel(surah, ayah)],
        ungrounded: [],
      });
    });
  }

  it("still refuses a named address whose numeric label was not retrieved", () => {
    expect(validateCitations("Lihat QS. al-Baqarah:284 …", [quranChunk(2, 286)])).toEqual({
      grounded: [],
      ungrounded: ["QS. al-Baqarah:284"],
    });
    expect(validateCitations("Lihat QS. al-Baqarah:286 …", [quranChunk(2, 285)])).toEqual({
      grounded: [],
      ungrounded: ["QS. al-Baqarah:286"],
    });
  });

  it("refuses a surah name the reviewed table does not carry", () => {
    expect(validateCitations("Lihat QS. Al-Foo:255 …", [quranChunk(2, 255)])).toEqual({
      grounded: [],
      ungrounded: ["QS. Al-Foo:255"],
    });
  });

  it("returns the numeric corpus label from the one shared grounding rule", () => {
    expect(groundingLabelsFor("QS. al-Baqarah:286", new Set([corpusLabel(2, 286)]), "")).toEqual([
      corpusLabel(2, 286),
    ]);
    expect(groundingLabelsFor("QS. al-Baqarah:286", new Set([corpusLabel(2, 285)]), "")).toBeNull();
  });

  it("resolves every address a named range declares, strict-whole", () => {
    const both = [quranChunk(2, 255), quranChunk(2, 256)];
    expect(validateCitations("Lihat QS. Al-Baqarah:255-256 …", both)).toEqual({
      grounded: [corpusLabel(2, 255), corpusLabel(2, 256)],
      ungrounded: [],
    });
    expect(validateCitations("Lihat QS. Al-Baqarah:255-256 …", [quranChunk(2, 255)])).toEqual({
      grounded: [],
      ungrounded: ["QS. Al-Baqarah:255-256"],
    });
    // A range of one resolves as its single address.
    expect(validateCitations("Lihat QS. Al-Fatihah:1–1 …", [quranChunk(1, 1)])).toEqual({
      grounded: [corpusLabel(1, 1)],
      ungrounded: [],
    });
    // The bound is the named surah's own count: Al-Fatihah has seven verses, so
    // a range past it is unenumerable and refuses even with its head retrieved.
    expect(validateCitations("Lihat QS. Al-Fatihah:1-9 …", [quranChunk(1, 1)])).toEqual({
      grounded: [],
      ungrounded: ["QS. Al-Fatihah:1-9"],
    });
  });

  it("records each drafted named label and the numeric labels the gate compared it as", () => {
    const draft = "Menurut QS. al-Baqarah:284, QS. Albaqarah:285, dan QS. 2:286 …";
    const known = knownCitationLabels([quranChunk(2, 284), quranChunk(2, 285), quranChunk(2, 286)]);
    expect(citationResolutionsIn(draft, known)).toEqual([
      { written: "QS. al-Baqarah:284", labels: [corpusLabel(2, 284)] },
      { written: "QS. Albaqarah:285", labels: [corpusLabel(2, 285)] },
    ]);
    const rangeKnown = knownCitationLabels([quranChunk(2, 255), quranChunk(2, 256)]);
    expect(citationResolutionsIn("Menurut QS. Al-Baqarah:255-256 …", rangeKnown)).toEqual([
      {
        written: "QS. Al-Baqarah:255-256",
        labels: [corpusLabel(2, 255), corpusLabel(2, 256)],
      },
    ]);
  });

  it("records a repeated named citation once, at its first appearance", () => {
    const known = knownCitationLabels([quranChunk(2, 284), quranChunk(2, 286)]);
    expect(
      citationResolutionsIn(
        "Menurut QS. al-Baqarah:286, QS. Albaqarah:284, dan QS. al-Baqarah:286 …",
        known,
      ),
    ).toEqual([
      { written: "QS. al-Baqarah:286", labels: [corpusLabel(2, 286)] },
      { written: "QS. Albaqarah:284", labels: [corpusLabel(2, 284)] },
    ]);
  });

  it("records nothing for a numeric or unknown-name citation", () => {
    expect(
      citationResolutionsIn(
        "Menurut QS. 2:286 dan QS. Al-Foo:255 …",
        knownCitationLabels([quranChunk(2, 286)]),
      ),
    ).toEqual([]);
  });

  it("grounds the retrieved named label as written and records no resolution the gate did not apply", () => {
    const named = "QS. al-Baqarah:286";
    const namedChunk: Chunk = {
      id: "c-named",
      text: "evidence",
      metadata: { citation: named },
    };
    expect(validateCitations(`Menurut ${named} …`, [namedChunk])).toEqual({
      grounded: [named],
      ungrounded: [],
    });
    expect(citationResolutionsIn(`Menurut ${named} …`, knownCitationLabels([namedChunk]))).toEqual(
      [],
    );
    const namedRange = "QS. Al-Baqarah:255-256";
    const namedRangeChunk: Chunk = {
      id: "c-named-range",
      text: "evidence",
      metadata: { citation: namedRange },
    };
    expect(validateCitations(`Lihat ${namedRange} …`, [namedRangeChunk]).grounded).toEqual([
      namedRange,
    ]);
    expect(
      citationResolutionsIn(`Lihat ${namedRange} …`, knownCitationLabels([namedRangeChunk])),
    ).toEqual([]);
  });
});
