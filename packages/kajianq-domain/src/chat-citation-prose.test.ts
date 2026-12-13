import { describe, expect, it } from "vite-plus/test";
import type { Chunk } from "@app/rag-core";
import { proseHadithSpansIn, questionCitationSpans } from "./chat-citation-prose";
import { addressedEvidenceIn, citationLabelScan } from "./chat-citation-reference";
import { validateCitations } from "./chat-citation-validator";

/** A retrieved chunk carrying the rendered citation the corpus wrote at ingest. */
function chunk(label: string): Chunk {
  return { id: `c-${label}`, text: "evidence", metadata: { citation: label } };
}

describe("proseHadithSpansIn — a source named the way a reader names it", () => {
  it("resolves the collection and address to the corpus's own label", () => {
    const spans = proseHadithSpansIn("What does Bukhari 735 say about raising the hands?");
    expect(spans).toHaveLength(1);
    expect(spans[0]?.label).toBe("HR. Bukhari no. 735");
  });

  it("reads a two-word collection name as one name", () => {
    expect(proseHadithSpansIn("Lihat Abu Dawud 1420 tentang …")[0]?.label).toBe(
      "HR. Abu Dawud no. 1420",
    );
    expect(proseHadithSpansIn("Menurut Ibn Majah 224 …")[0]?.label).toBe("HR. Ibn Majah no. 224");
  });

  it("accepts the sahih and connector spellings readers use", () => {
    for (const text of [
      "Sahih al-Bukhari 735",
      "Sahih Bukhari 735",
      "Shahih Bukhari 735",
      "hadis Bukhari 735",
      "HR Bukhari no 735",
      "Bukhari #735",
      "Bukhari nomor 735",
    ]) {
      expect(proseHadithSpansIn(text)[0]?.label, text).toBe("HR. Bukhari no. 735");
    }
  });

  it("names nothing for a word that is not a collection the registry carries", () => {
    // The registry is the only authority: prose mentions numbers constantly, so an
    // unknown name must yield no span at all rather than a dropped one.
    expect(proseHadithSpansIn("Tafsir 735")).toEqual([]);
    expect(proseHadithSpansIn("the year 735")).toEqual([]);
    expect(proseHadithSpansIn("QS. 2:286")).toEqual([]);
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
});

describe("citationLabelScan — the retrieval read sees the prose form", () => {
  it("resolves the Golden Set question's own phrasing to a stored identity", () => {
    const scan = citationLabelScan(
      "Trace the chain of transmission for Bukhari 735, the report that the Prophet raised his hands in prayer.",
    );
    expect(scan.dropped).toEqual([]);
    expect(scan.references).toEqual([
      {
        label: "HR. Bukhari no. 735",
        sourceType: "hadith",
        match: { collection: "bukhari", hadithNo: "735" },
      },
    ]);
  });
});

describe("grounding does not widen with retrieval", () => {
  it("does not ground a draft citing the prose spelling, on a retrieved canonical label", () => {
    // The prose reading decides which rows retrieval READS. The grammar still
    // decides what a citation is, so a draft writing "Bukhari 735" grounds
    // nothing — and is not accused of anything either, because the gate only
    // judges spans its own grammar reads. The gate's judgement is unchanged in
    // both directions; that is the boundary this change must not move.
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
