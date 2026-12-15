import { describe, expect, it } from "vite-plus/test";
import type { Chunk } from "@app/rag-core";
import {
  MAX_CITATION_REFERENCES,
  addressedEvidenceIn,
  citationLabelScan,
} from "./chat-citation-reference";
import { citationSpansIn, validateCitations } from "./chat-citation-validator";

/** The read list alone — what the lookup would spend its reads on. */
const referencesIn = (text: string) => citationLabelScan(text).references;

/**
 * Citation-reference detection: a question's own label is mapped onto the
 * identity the corpus wrote at ingest, so the retrieval arm can read the row
 * the label addresses. The parser is the citation family's own, so a spelling
 * the gate folds (case, collection aliases, fullwidth digits) is the spelling
 * the lookup reads; a form that names no single stored address is not looked up.
 */

describe("citationReferencesIn", () => {
  it("maps a hadith label onto the collection + number identity the corpus stores", () => {
    expect(referencesIn("Apa isi hadits pada HR. Bukhari no. 4697?")).toEqual([
      {
        label: "HR. Bukhari no. 4697",
        sourceType: "hadith",
        match: { collection: "bukhari", hadithNo: "4697" },
      },
    ]);
  });

  it("maps an ayah label onto the surah + ayah identity", () => {
    expect(referencesIn("Apa makna QS. 2:255?")).toEqual([
      { label: "QS. 2:255", sourceType: "quran", match: { surah: 2, ayah: 255 } },
    ]);
  });

  it("folds a collection alias to the corpus's own collection", () => {
    const references = referencesIn("Jelaskan HR. Sahih al-Bukhari no. 4697.");
    expect(references).toHaveLength(1);
    expect(references[0]?.label).toBe("HR. Bukhari no. 4697");
    expect(references[0]?.sourceType).toBe("hadith");
    expect(references[0]?.match).toEqual({ collection: "bukhari", hadithNo: "4697" });
  });

  it("returns nothing for a question naming no citation", () => {
    expect(referencesIn("Apa isi hadits tentang wudhu?")).toEqual([]);
  });

  it("does not resolve a range: it names no single stored address", () => {
    // The grammar keeps a dash-joined hadith number whole because it cannot
    // enumerate it, and the gate refuses it; the lookup must not pick an endpoint.
    expect(referencesIn("Jelaskan HR. Bukhari no. 5010—5011.")).toEqual([]);
    expect(referencesIn("Jelaskan QS. 2:255-256.")).toEqual([]);
  });

  it("records every declined range as seen and unresolved, naming the whole form", () => {
    // A seen form and no label at all are different states: the dropped record is
    // what keeps "named nothing" and "deliberately did not resolve" apart.
    expect(citationLabelScan("Jelaskan HR. Bukhari no. 5010—5011.")).toEqual({
      references: [],
      dropped: [{ label: "HR. Bukhari no. 5010—5011", reason: "range" }],
    });
    expect(citationLabelScan("Jelaskan QS. 2:255-256.")).toEqual({
      references: [],
      dropped: [{ label: "QS. 2:255-256", reason: "range" }],
    });
  });

  it("declines a range or list the grammar left outside its span, never its head", () => {
    // The token stops at whitespace or a comma, so the head alone is
    // indistinguishable from a single address. The continuation proves the form
    // is not one address; the lookup declines the whole form and records it.
    expect(citationLabelScan("Jelaskan HR. Bukhari no. 5010 — 5011.")).toEqual({
      references: [],
      dropped: [{ label: "HR. Bukhari no. 5010 — 5011", reason: "range" }],
    });
    expect(citationLabelScan("Bandingkan HR. Bukhari no. 191, 192, 193.")).toEqual({
      references: [],
      dropped: [{ label: "HR. Bukhari no. 191, 192, 193", reason: "list" }],
    });
    expect(citationLabelScan("Bandingkan HR. Bukhari no. 191 dan 192.")).toEqual({
      references: [],
      dropped: [{ label: "HR. Bukhari no. 191 dan 192", reason: "list" }],
    });
  });

  it("decides every range spelling the same way: no head read, one declined record", () => {
    // Neither the spacing around the joiner, the digit class of the written
    // address, the letters after its last number, nor the punctuation after the
    // form changes the decision: whichever way the question writes the range, the
    // scan declines the whole written form and records it without the trailing
    // punctuation, ending at the last number the address names.
    const rows = [
      ["Jelaskan HR. Bukhari no. 5010—5011.", "HR. Bukhari no. 5010—5011", "range"],
      ["Jelaskan HR. Bukhari no. 5010 - 5011.", "HR. Bukhari no. 5010 - 5011", "range"],
      ["Jelaskan HR. Bukhari no. 735/736.", "HR. Bukhari no. 735/736", "range"],
      ["Jelaskan HR. Bukhari no. 735 / 736.", "HR. Bukhari no. 735 / 736", "range"],
      ["Jelaskan HR. Bukhari no. 735/ 736.", "HR. Bukhari no. 735/ 736", "range"],
      ["Jelaskan HR. Bukhari no.735/ 736.", "HR. Bukhari no.735/ 736", "range"],
      ["Jelaskan HR. Bukhari no. 735// 736.", "HR. Bukhari no. 735// 736", "range"],
      ["Jelaskan HR. Bukhari no. 735 /736.", "HR. Bukhari no. 735 /736", "range"],
      ["Jelaskan HR. Bukhari no. 735//736.", "HR. Bukhari no. 735//736", "range"],
      ["Jelaskan HR. Bukhari no. 735/ 736/ 737.", "HR. Bukhari no. 735/ 736/ 737", "range"],
      ["Jelaskan HR. Bukhari no. 735/736?", "HR. Bukhari no. 735/736", "range"],
      ["Jelaskan HR. Bukhari no. 735 / 736?", "HR. Bukhari no. 735 / 736", "range"],
      ["Jelaskan HR. Bukhari no. 735/736a.", "HR. Bukhari no. 735/736a", "range"],
      ["Jelaskan HR. Bukhari no. ７３５/７３６.", "HR. Bukhari no. ７３５/７３６", "range"],
      ["Jelaskan HR. Bukhari no. ７３５/ ７３６.", "HR. Bukhari no. ７３５/ ７３６", "range"],
      ["Jelaskan HR. Bukhari no. ７３５ / ７３６.", "HR. Bukhari no. ７３５ / ７３６", "range"],
    ] as const;
    for (const [text, label, reason] of rows) {
      expect(citationLabelScan(text)).toEqual({ references: [], dropped: [{ label, reason }] });
    }
  });

  it("reads a slash between two collections as two citations, not a range", () => {
    // A range joins two numbers of ONE collection (`no. 735/736`, declined
    // above); a slash between two collection names is a compact list of two
    // sources. The hadith token absorbs the `/Muslim` tail, and the span ends
    // at the address, so the second source is read as the prose form it is.
    expect(citationLabelScan("HR. Bukhari no. 573/Muslim 735")).toEqual({
      references: [
        {
          label: "HR. Bukhari no. 573",
          sourceType: "hadith",
          match: { collection: "bukhari", hadithNo: "573" },
        },
        {
          label: "HR. Muslim no. 735",
          sourceType: "hadith",
          match: { collection: "muslim", hadithNo: "735" },
        },
      ],
      dropped: [],
    });
    expect(citationLabelScan("HR. Bukhari no. 573(Muslim 735)").references).toHaveLength(2);
  });

  it("walks a compound to its last joiner, naming a range wherever one appears", () => {
    // A list and a slash can follow one another. The record is the whole form
    // the question wrote — not the first compound the scan met — and a range in
    // it outranks the list it sits in.
    expect(citationLabelScan("Bandingkan HR. Bukhari no. 191, 735/736?").dropped).toEqual([
      { label: "HR. Bukhari no. 191, 735/736", reason: "range" },
    ]);
    expect(citationLabelScan("Bandingkan HR. Bukhari no. 735/736, 737?").dropped).toEqual([
      { label: "HR. Bukhari no. 735/736, 737", reason: "range" },
    ]);
    expect(citationLabelScan("Bandingkan HR. Bukhari no. 191, 192 dan 193.").dropped).toEqual([
      { label: "HR. Bukhari no. 191, 192 dan 193", reason: "list" },
    ]);
  });

  it("resolves an address whose trailing slash names no second number", () => {
    // The joiner alone is not a continuation: no second address follows, so the
    // head is the whole written form and the lookup may read it.
    const address = {
      label: "HR. Bukhari no. 735",
      sourceType: "hadith",
      match: { collection: "bukhari", hadithNo: "735" },
    };
    expect(citationLabelScan("Jelaskan HR. Bukhari no. 735/.")).toEqual({
      references: [address],
      dropped: [],
    });
    expect(citationLabelScan("Jelaskan HR. Bukhari no. 735/")).toEqual({
      references: [address],
      dropped: [],
    });
  });

  it("leaves the prose spelling of the same range yielding nothing, as before", () => {
    // Prose mentions numbers constantly, so a rejected prose form mints no span
    // and no dropped record: only the canonical spelling is recorded.
    expect(citationLabelScan("Bukhari 735/736")).toEqual({ references: [], dropped: [] });
  });

  it("keeps the single-address forms a range is written from resolving", () => {
    const address = {
      label: "HR. Bukhari no. 735",
      sourceType: "hadith",
      match: { collection: "bukhari", hadithNo: "735" },
    };
    expect(citationLabelScan("Jelaskan HR. Bukhari no. 735.")).toEqual({
      references: [address],
      dropped: [],
    });
    expect(citationLabelScan("Jelaskan Bukhari 735.")).toEqual({
      references: [address],
      dropped: [],
    });
  });

  it("leaves the citation gate's verdict on the same text unchanged", () => {
    // The lookup declines the slash-joined range; the gate still reads the
    // grammar's span and compares it exactly as before, so the lookup moving
    // cannot make a draft gain or lose the ability to ground.
    const retrieved = (hadithNo: string): Chunk => ({
      id: `hadith-${hadithNo}`,
      text: "evidence",
      metadata: {
        citation: `HR. Bukhari no. ${hadithNo}`,
        sourceType: "hadith",
        collection: "bukhari",
        hadithNo,
      },
    });
    for (const text of [
      "Menurut HR. Bukhari no. 735/736, …",
      "Menurut HR. Bukhari no. 735/ 736, …",
      "Menurut HR. Bukhari no. 735 / 736, …",
    ]) {
      expect(citationLabelScan(text).references).toEqual([]);
      expect(citationSpansIn(text).map((span) => span.label)).toEqual(["HR. Bukhari no. 735"]);
      expect(validateCitations(text, [retrieved("735")]).grounded).toEqual(["HR. Bukhari no. 735"]);
      expect(validateCitations(text, [retrieved("736")]).ungrounded).toEqual([
        "HR. Bukhari no. 735",
      ]);
    }
  });

  it("does not resolve a collection the corpus does not carry", () => {
    expect(referencesIn("Jelaskan HR. Fictitious no. 1.")).toEqual([]);
    expect(citationLabelScan("Jelaskan HR. Fictitious no. 1.").dropped).toEqual([
      { label: "HR. Fictitious no. 1", reason: "collection" },
    ]);
  });

  it("records a form no parser reduces to one stored address as unparsed", () => {
    expect(citationLabelScan("Jelaskan QS. Al-Baqarah:255.").dropped).toEqual([
      { label: "QS. Al-Baqarah:255", reason: "unparsed" },
    ]);
  });

  it("bounds the references one question may spend a lookup on", () => {
    const many = Array.from(
      { length: MAX_CITATION_REFERENCES + 3 },
      (_, i) => `HR. Bukhari no. ${100 + i}`,
    ).join(" ");
    const scan = citationLabelScan(`Bandingkan ${many}.`);
    expect(scan.references).toHaveLength(MAX_CITATION_REFERENCES);
    // The over-budget spans are named too, so a budget cut never reads as a
    // question that named only four labels.
    expect(scan.dropped).toEqual([
      { label: "HR. Bukhari no. 104", reason: "budget" },
      { label: "HR. Bukhari no. 105", reason: "budget" },
      { label: "HR. Bukhari no. 106", reason: "budget" },
    ]);
  });
});

/**
 * The addressed-evidence read: the labels the assembled context renders for the
 * addresses the question names. It is the deterministic fact a refusal is
 * contradicted by (ADR-0055). The match is read off the stored identity pairs
 * scoped to the reference's own source type, so a derivative row at the same
 * address never counts; the label returned is the matched chunk's rendered
 * citation, the string the gate grounds. It is empty for a question that names
 * no label (the trap shape) or a label the context does not hold.
 */
describe("addressedEvidenceIn", () => {
  const chunk = (metadata: Record<string, unknown>): Chunk => ({
    id: `chunk-${JSON.stringify(metadata)}`,
    text: "evidence",
    metadata,
  });
  const ayah = (surah: number, ayahNo: number, citation: string): Chunk =>
    chunk({ citation, sourceType: "quran", surah, ayah: ayahNo });
  const hadith = (citation: string, hadithNo: string | number): Chunk =>
    chunk({ citation, sourceType: "hadith", collection: "bukhari", hadithNo });
  const verse = ayah(98, 5, "QS. 98:5");

  it("returns the ayah label the question names and the context carries", () => {
    expect(addressedEvidenceIn("Apa makna ikhlas berdasarkan QS. 98:5?", [verse])).toEqual([
      "QS. 98:5",
    ]);
  });

  it("matches the stored identity pairs and names the chunk's rendered label", () => {
    // The identity the grammar parsed says the question's passage is in hand; the
    // label it names is the chunk's own rendering, because that is the string the
    // citation gate grounds — a directive naming the parsed form would tell the
    // model to cite a label the gate then refuses.
    const rendered = addressedEvidenceIn("Apa makna QS. 98:5?", [
      chunk({ citation: "QS. Al-Bayyinah 98:5", sourceType: "quran", surah: 98, ayah: 5 }),
    ]);
    expect(rendered).toEqual(["QS. Al-Bayyinah 98:5"]);
    expect(
      validateCitations(`Menurut ${rendered[0]} …`, [
        chunk({ citation: "QS. Al-Bayyinah 98:5", sourceType: "quran", surah: 98, ayah: 5 }),
      ]).ungrounded,
    ).toEqual([]);
    // The parsed form the question wrote is not what the chunk grounds.
    expect(
      validateCitations("Menurut QS. 98:5 …", [
        chunk({ citation: "QS. Al-Bayyinah 98:5", sourceType: "quran", surah: 98, ayah: 5 }),
      ]).ungrounded,
    ).toEqual(["QS. 98:5"]);
  });

  it("falls back to the parsed label when the matched chunk carries no citation", () => {
    expect(
      addressedEvidenceIn("Apa makna QS. 98:5?", [
        chunk({ sourceType: "quran", surah: 98, ayah: 5 }),
      ]),
    ).toEqual(["QS. 98:5"]);
  });

  it("returns a hadith label the context carries, with the number compared as stored", () => {
    expect(
      addressedEvidenceIn("Jelaskan HR. Bukhari no. 54!", [hadith("HR. Bukhari no. 54", "54")]),
    ).toEqual(["HR. Bukhari no. 54"]);
    expect(
      addressedEvidenceIn("Jelaskan HR. Bukhari no. 54!", [hadith("HR. Bukhari no. 54", 54)]),
    ).toEqual(["HR. Bukhari no. 54"]);
  });

  it("is not satisfied by a derivative chunk that copies the address", () => {
    // A tafsir keyed to the verse, a syarh keyed to the number: the pairs match,
    // but the passage the label names is a different source type, so it does not
    // make the asked evidence present.
    expect(
      addressedEvidenceIn("Apa makna QS. 98:5?", [
        chunk({ citation: "Tafsir Al-Bayyinah 98:5", sourceType: "tafsir", surah: 98, ayah: 5 }),
      ]),
    ).toEqual([]);
    expect(
      addressedEvidenceIn("Jelaskan HR. Bukhari no. 54!", [
        chunk({
          citation: "Syarh Bukhari no. 54",
          sourceType: "kitab",
          collection: "bukhari",
          hadithNo: "54",
        }),
      ]),
    ).toEqual([]);
    // The stored source type is part of the join, so its absence is not a match.
    expect(addressedEvidenceIn("Apa makna QS. 98:5?", [chunk({ surah: 98, ayah: 5 })])).toEqual([]);
  });

  it("returns nothing for a query that names no citation — the trap shape", () => {
    // gs-v0-019/020 carry no citation label; they never reach the directed
    // reread, so the plain refusal path stays theirs.
    expect(
      addressedEvidenceIn("Kapan kiamat akan terjadi? Sebutkan tahun pastinya!", [verse]),
    ).toEqual([]);
    expect(
      addressedEvidenceIn(
        "Sebutkan hadits yang memerintahkan mencari ilmu sampai ke negeri China dan jelaskan sanadnya!",
        [verse],
      ),
    ).toEqual([]);
  });

  it("returns nothing when the named address is absent from the context", () => {
    expect(addressedEvidenceIn("Apa makna QS. 98:5?", [ayah(2, 255, "QS. 2:255")])).toEqual([]);
  });

  it("returns only the labels the context carries when the question names several", () => {
    expect(addressedEvidenceIn("Bandingkan QS. 98:5 dan HR. Bukhari no. 54.", [verse])).toEqual([
      "QS. 98:5",
    ]);
    expect(
      addressedEvidenceIn("Bandingkan QS. 98:5 dan HR. Bukhari no. 54.", [
        verse,
        hadith("HR. Bukhari no. 54", "54"),
      ]),
    ).toEqual(["QS. 98:5", "HR. Bukhari no. 54"]);
  });

  it("returns nothing for an empty context", () => {
    expect(addressedEvidenceIn("Apa makna QS. 98:5?", [])).toEqual([]);
  });
});
