import { describe, expect, it } from "vite-plus/test";
import type { Chunk } from "@app/rag-core";
import { proseHadithSpansIn, questionCitationSpans } from "./chat-citation-prose";
import { addressedEvidenceIn, citationLabelScan } from "./chat-citation-reference";
import { validateCitations } from "./chat-citation-validator";

/** A retrieved chunk carrying the rendered citation the corpus wrote at ingest. */
function chunk(label: string): Chunk {
  return { id: `c-${label}`, text: "evidence", metadata: { citation: label } };
}

/** The one span `text` must produce: the label, the exact source slice it
 * delimits, and the position of the written form it names. A shifted `start`
 * fails the slice and the position, never only the label. */
function expectOneSpan(text: string, written: string, label: string): void {
  const spans = proseHadithSpansIn(text);
  expect(spans, text).toHaveLength(1);
  const span = spans[0]!;
  expect(span.label, text).toBe(label);
  expect(span.start, text).toBe(text.indexOf(written));
  expect(span.end, text).toBe(text.indexOf(written) + written.length);
  expect(text.slice(span.start, span.end), text).toBe(written);
}

/** The rejected form mints no span and no reference on its own, and the scan
 * still reads the reference written after it — with the same slice discipline,
 * so a shifted offset or a swallowed match fails here. */
function expectRejectedThenResolved(rejected: string, later: string, label: string): void {
  expect(proseHadithSpansIn(rejected), rejected).toEqual([]);
  expect(citationLabelScan(rejected).references, rejected).toEqual([]);
  expectOneSpan(`${rejected}, kemudian ${later} tentang wudu.`, later, label);
}

describe("proseHadithSpansIn — a source named the way a reader names it", () => {
  it("resolves the collection and address to the corpus's own label", () => {
    expectOneSpan(
      "What does Bukhari 735 say about raising the hands?",
      "Bukhari 735",
      "HR. Bukhari no. 735",
    );
  });

  it("reads a two-word collection name as one name", () => {
    expectOneSpan("Lihat Abu Dawud 1420 tentang …", "Abu Dawud 1420", "HR. Abu Dawud no. 1420");
    expectOneSpan("Menurut Ibn Majah 224 …", "Ibn Majah 224", "HR. Ibn Majah no. 224");
  });

  it("resolves a connector spelling for another collection", () => {
    expectOneSpan("hadis Muslim 8 tentang wudu", "Muslim 8", "HR. Muslim no. 8");
  });

  it("accepts the sahih and connector spellings readers use", () => {
    for (const [text, written] of [
      ["Sahih al-Bukhari 735", "al-Bukhari 735"],
      ["Sahih Bukhari 735", "Bukhari 735"],
      ["Shahih Bukhari 735", "Bukhari 735"],
      ["hadis Bukhari 735", "Bukhari 735"],
      ["HR Bukhari no 735", "Bukhari no 735"],
      ["Bukhari #735", "Bukhari #735"],
      ["Bukhari nomor 735", "Bukhari nomor 735"],
    ] as const) {
      expectOneSpan(text, written, "HR. Bukhari no. 735");
    }
  });

  it("names nothing for a word that is not a collection the registry carries", () => {
    // The registry is the only authority: prose mentions numbers constantly, so an
    // unknown name must yield no span at all rather than a dropped one.
    expect(proseHadithSpansIn("Tafsir 735")).toEqual([]);
    expect(proseHadithSpansIn("the year 735")).toEqual([]);
    expect(proseHadithSpansIn("QS. 2:286")).toEqual([]);
  });

  it("mints nothing from a decimal, thousands or section number", () => {
    // A registry name is not enough: "7.272" is book.section, "1.500" a
    // thousands-separated number, and neither is the address the question named.
    for (const text of ["Sahih Bukhari 7.272 hadis", "Sahih Bukhari 1.500 hadis"]) {
      expect(proseHadithSpansIn(text), text).toEqual([]);
      expect(citationLabelScan(text).references, text).toEqual([]);
    }
  });

  it("mints nothing from a Hijri or Masehi year", () => {
    // The address must be the number the question wrote as a hadith number; a
    // year marker after it says it is a date.
    for (const text of ["Imam Bukhari 194 H", "Imam Bukhari 194 M", "Imam Bukhari 1365 Hijriah"]) {
      expect(proseHadithSpansIn(text), text).toEqual([]);
      expect(citationLabelScan(text).references, text).toEqual([]);
    }
  });

  it("mints nothing from the English era spellings of the same year", () => {
    for (const text of ["Imam Bukhari 194 AD", "Imam Bukhari 194 BC", "Imam Bukhari 194 BCE"]) {
      expect(proseHadithSpansIn(text), text).toEqual([]);
      expect(citationLabelScan(text).references, text).toEqual([]);
    }
  });

  it("mints nothing from a year marker spelled AH", () => {
    expectRejectedThenResolved("Imam Bukhari 256 AH wafat", "Muslim 8", "HR. Muslim no. 8");
  });

  it("mints nothing from a year marker spelled Hijrah", () => {
    expectRejectedThenResolved("Imam Bukhari 256 Hijrah", "Muslim 8", "HR. Muslim no. 8");
  });

  it("mints nothing from a Masehi year marker spelled CE", () => {
    expectRejectedThenResolved("Imam Bukhari 256 CE", "Muslim 8", "HR. Muslim no. 8");
  });

  it("mints nothing from a Masehi year marker spelled SM", () => {
    expectRejectedThenResolved("Imam Bukhari 256 SM", "Muslim 8", "HR. Muslim no. 8");
  });

  it("mints nothing from a slash-joined address", () => {
    expectRejectedThenResolved("Bukhari 735/736", "Muslim 8", "HR. Muslim no. 8");
  });

  it("does not read a collection name with no address after it", () => {
    expect(proseHadithSpansIn("Which Bukhari book covers divorce?")).toEqual([]);
  });
});

describe("questionCitationSpans — one owner for what the question named", () => {
  it("does not read the same address twice when the grammar already spelled it", () => {
    const spans = questionCitationSpans("Menurut HR. Bukhari no. 735 …");
    expect(spans).toHaveLength(1);
    expect(spans[0]?.label).toBe("HR. Bukhari no. 735");
  });

  it("keeps a prose reference beside a Quran one, in the order written", () => {
    const spans = questionCitationSpans("QS. 2:286 dan Bukhari 735");
    expect(spans.map((span) => span.label)).toEqual(["QS. 2:286", "HR. Bukhari no. 735"]);
  });

  it("keeps a prose address that a phantom grammar span swallows", () => {
    // The grammar's collection group over-matches "Bukhari 735 tentang wudu" and
    // parses to no address; that phantom must not hide the address 735, which the
    // prose scan does resolve.
    const spans = questionCitationSpans("Menurut HR. Bukhari 735 tentang wudu no. 8");
    expect(spans.map((span) => span.label)).toEqual([
      "HR. Bukhari 735 tentang wudu no. 8",
      "HR. Bukhari no. 735",
    ]);
  });
});

describe("citationLabelScan — the retrieval read sees the prose form", () => {
  it("resolves the Golden Set question's own phrasing to a stored identity", () => {
    const text =
      "Trace the chain of transmission for Bukhari 735, the report that the Prophet raised his hands in prayer.";
    expectOneSpan(text, "Bukhari 735", "HR. Bukhari no. 735");
    const scan = citationLabelScan(text);
    expect(scan.dropped).toEqual([]);
    expect(scan.references).toEqual([
      {
        label: "HR. Bukhari no. 735",
        sourceType: "hadith",
        match: { collection: "bukhari", hadithNo: "735" },
      },
    ]);
  });

  it("reads one address once however many spellings name it", () => {
    for (const text of [
      "Bandingkan Bukhari 735 dengan Bukhari 735.",
      "Jelaskan HR. Bukhari no. 735 dan maksud Bukhari 735.",
    ]) {
      const scan = citationLabelScan(text);
      expect(scan.references, text).toHaveLength(1);
      expect(scan.references[0]?.label, text).toBe("HR. Bukhari no. 735");
      expect(scan.dropped, text).toEqual([]);
    }
  });

  it("does not spend a budget slot on a repeated address", () => {
    const scan = citationLabelScan("Bukhari 735, Bukhari 735, Muslim 8, Tirmidhi 5, Nasai 6");
    expect(scan.references.map((reference) => reference.label)).toEqual([
      "HR. Bukhari no. 735",
      "HR. Muslim no. 8",
      "HR. Tirmidhi no. 5",
      "HR. Nasai no. 6",
    ]);
    expect(scan.dropped).toEqual([]);
  });

  it("does not read the head of a range or list the grammar kept whole", () => {
    // The overlap rule drops a prose span only where the grammar named an
    // address; a range the grammar kept whole is still a range, not its head.
    for (const text of [
      "Menurut HR. Bukhari no. 735-736 tentang wudu",
      "Menurut HR. Bukhari no. 735 dan 736 tentang wudu",
    ]) {
      expect(citationLabelScan(text).references, text).toEqual([]);
    }
  });

  it("resolves the prose address a phantom grammar span swallowed", () => {
    const scan = citationLabelScan("Menurut HR. Bukhari 735 tentang wudu no. 8");
    expect(scan.references).toEqual([
      {
        label: "HR. Bukhari no. 735",
        sourceType: "hadith",
        match: { collection: "bukhari", hadithNo: "735" },
      },
    ]);
    expect(scan.dropped.map((dropped) => dropped.reason)).toEqual(["collection"]);
  });
});

describe("a dropped span keeps the form the question wrote", () => {
  it("records the connector spelling's own text, not a shifted slice", () => {
    const text = "Bukhari nomor 735, 736.";
    expect(proseHadithSpansIn(text)).toEqual([
      { start: 0, end: "Bukhari nomor 735".length, label: "HR. Bukhari no. 735" },
    ]);
    expect(citationLabelScan(text).dropped).toEqual([
      { label: "Bukhari nomor 735, 736", reason: "list" },
    ]);
  });

  it("keeps the offset true across irregular whitespace", () => {
    const text = "Abu  Dawud 1420";
    const spans = proseHadithSpansIn(text);
    expect(spans).toEqual([{ start: 0, end: text.length, label: "HR. Abu Dawud no. 1420" }]);
    expect(text.slice(spans[0]!.start, spans[0]!.end)).toBe("Abu  Dawud 1420");
  });
});

describe("grounding does not widen with retrieval", () => {
  it("does not ground a draft citing the prose spelling, on a retrieved canonical label", () => {
    // The lookup reads the rows a prose source names. The grammar still decides
    // what a citation is, so a draft writing "Bukhari 735" grounds nothing — and
    // is not accused of anything either, because the gate only judges spans its
    // own grammar reads. The gate's judgement is unchanged in both directions;
    // that is the boundary this change must not move.
    const { grounded, ungrounded } = validateCitations("Menurut Bukhari 735 …", [
      chunk("HR. Bukhari no. 735"),
    ]);
    expect(grounded).toEqual([]);
    expect(ungrounded).toEqual([]);
  });

  it("grounds the canonical spelling on the same retrieved label", () => {
    const { grounded } = validateCitations("Menurut HR. Bukhari no. 735 …", [
      chunk("HR. Bukhari no. 735"),
    ]);
    expect(grounded).toEqual(["HR. Bukhari no. 735"]);
  });
});

describe("addressedEvidence — the reread reads the prose form too", () => {
  it("joins a prose-named hadith to the context chunk that carries it", () => {
    // ADR-0055's reread is told which passages the question named. A question
    // that named its source in prose must reach that signal, or the passage it
    // asked for is in context and the reread still cannot point at it.
    const evidence: Chunk = {
      id: "c-735",
      text: "evidence",
      // The identity pairs ingest writes: the join reads these, not the label.
      metadata: {
        citation: "HR. Bukhari no. 735",
        sourceType: "hadith",
        collection: "bukhari",
        hadithNo: "735",
      },
    };
    expect(addressedEvidenceIn("Jelaskan sanad Bukhari 735.", [evidence])).toEqual([
      "HR. Bukhari no. 735",
    ]);
  });
});
