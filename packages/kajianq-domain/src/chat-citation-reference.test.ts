import { describe, expect, it } from "vite-plus/test";
import type { Chunk } from "@app/rag-core";
import {
  MAX_CITATION_REFERENCES,
  addressedEvidenceIn,
  citationLabelScan,
} from "./chat-citation-reference";
import { citationSpansIn, validateCitations } from "./chat-citation-validator";
import { formatHadithCitation } from "./hadith-source";
import { formatQuranCitation } from "./quran-source";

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

  it("decides every compound spelling the same way: no head read, one declined record", () => {
    // Neither the spelling of the joiner, the spacing around it, the digit class
    // of the written address, the letters after its last number, a grade, bracket
    // or formatting tail, nor the punctuation after the form changes the decision:
    // whichever way the question writes a range or a list, the scan declines the
    // whole written form and records it without the trailing punctuation, ending
    // at the last number the address names. The Quran and hadith rows sit in one
    // table so a spelling added to one family cannot leave the other half-read.
    const hadith = formatHadithCitation({ collection: "bukhari", hadithNo: "735" });
    const graded = formatHadithCitation({
      collection: "bukhari",
      hadithNo: "735",
      grade: "sahih",
    });
    const ayah = formatQuranCitation({ sourceType: "quran", surah: 2, ayah: 255 });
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
      [`Jelaskan ${ayah}/256.`, `${ayah}/256`, "range"],
      [`Jelaskan ${ayah} / 256.`, `${ayah} / 256`, "range"],
      [`Jelaskan ${ayah}/ 256.`, `${ayah}/ 256`, "range"],
      [`Jelaskan ${ayah} /256.`, `${ayah} /256`, "range"],
      [`Jelaskan ${ayah}//256.`, `${ayah}//256`, "range"],
      [`Jelaskan ${ayah}/256/257.`, `${ayah}/256/257`, "range"],
      [`Jelaskan ${ayah}/256?`, `${ayah}/256`, "range"],
      [`Jelaskan ${ayah}/2:256.`, `${ayah}/2:256`, "range"],
      [`Jelaskan ${ayah}; 2:256.`, `${ayah}; 2:256`, "list"],
      [`Jelaskan ${ayah} dan 2:256.`, `${ayah} dan 2:256`, "list"],
      [`Jelaskan ${ayah} s/d. 256.`, `${ayah} s/d. 256`, "list"],
      [`Bandingkan ${hadith}, 736.`, `${hadith}, 736`, "list"],
      [`Bandingkan ${hadith},736.`, `${hadith},736`, "list"],
      [`Bandingkan ${hadith}; 736.`, `${hadith}; 736`, "list"],
      [`Bandingkan ${hadith};736.`, `${hadith};736`, "list"],
      [`Bandingkan ${hadith} & 736.`, `${hadith} & 736`, "list"],
      [`Bandingkan ${hadith}&736.`, `${hadith}&736`, "list"],
      [`Bandingkan ${hadith} + 736.`, `${hadith} + 736`, "list"],
      [`Bandingkan ${hadith}+736.`, `${hadith}+736`, "list"],
      [`Bandingkan ${hadith} ~ 736.`, `${hadith} ~ 736`, "list"],
      [`Bandingkan ${hadith}~736.`, `${hadith}~736`, "list"],
      [`Bandingkan ${hadith} atau 736.`, `${hadith} atau 736`, "list"],
      [`Bandingkan ${hadith} dan 736.`, `${hadith} dan 736`, "list"],
      [`Bandingkan ${hadith} s.d. 736.`, `${hadith} s.d. 736`, "list"],
      [`Bandingkan ${hadith} s/d 736.`, `${hadith} s/d 736`, "list"],
      [`Bandingkan ${hadith} s/d. 736.`, `${hadith} s/d. 736`, "list"],
      [`Bandingkan ${hadith} DAN 736.`, `${hadith} DAN 736`, "list"],
      [`Bandingkan ${hadith} S/D. 736.`, `${hadith} S/D. 736`, "list"],
      [`Bandingkan ${ayah}; 256.`, `${ayah}; 256`, "list"],
      [`Bandingkan [${ayah}]; 256.`, `${ayah}]; 256`, "list"],
      [`Jelaskan ${ayah} (ayat kursi) — 256.`, `${ayah} (ayat kursi) — 256`, "range"],
      [`Bandingkan ${graded}; 736.`, `${graded}; 736`, "list"],
      [`Bandingkan ${graded} & 736.`, `${graded} & 736`, "list"],
      [`Bandingkan ${graded}/736.`, `${graded}/736`, "range"],
      [`Bandingkan **${graded}**; 736.`, `HR. Bukhari no. 735 (Sahih)**; 736`, "list"],
      [`Bandingkan **${hadith}**; 736.`, `${hadith}**; 736`, "list"],
      [`Bandingkan [${hadith}]; 736.`, `${hadith}]; 736`, "list"],
      [`Bandingkan “${hadith}”; 736.`, `${hadith}”; 736`, "list"],
      [`Bandingkan ${hadith}[1]; 736.`, `${hadith}[1]; 736`, "list"],
      [`Bandingkan ${hadith} [Sahih]; 736.`, `${hadith} [Sahih]; 736`, "list"],
      [`Bandingkan ${hadith} (Sahih, Muslim); 736.`, `${hadith} (Sahih, Muslim); 736`, "list"],
      [`Bandingkan ${hadith} (Sahih; no. 736).`, `${hadith} (Sahih; no. 736)`, "list"],
      [`Bandingkan ${hadith} (Sahih, 736).`, `${hadith} (Sahih, 736)`, "list"],
      [`Bandingkan ${hadith} (Sahib/736).`, `${hadith} (Sahib/736)`, "range"],
      [`Bandingkan ${hadith} [Sahih; 736].`, `${hadith} [Sahih; 736]`, "list"],
      [`Bandingkan ${hadith} [Sahih, 736].`, `${hadith} [Sahih, 736]`, "list"],
      [`Bandingkan ${hadith} [Sahih/736].`, `${hadith} [Sahih/736]`, "range"],
      [`Bandingkan ${hadith}; 736 (Sahih; 737).`, `${hadith}; 736 (Sahih; 737)`, "list"],
      [`Bandingkan ${hadith}:1; 736.`, `${hadith}:1; 736`, "list"],
      [`Bandingkan ${hadith}¹; 736.`, `${hadith}¹; 736`, "list"],
      [`Bandingkan ${hadith} (Sahih (Bukhari)); 736.`, `${hadith} (Sahih (Bukhari)); 736`, "list"],
      [`Bandingkan ${hadith} (Sahih (no. 736)).`, `${hadith} (Sahih (no. 736))`, "list"],
      [`Bandingkan ${hadith} [Sahih [Bukhari]]; 736.`, `${hadith} [Sahih [Bukhari]]; 736`, "list"],
      [`Bandingkan ${hadith} (Sahih [no. 736]).`, `${hadith} (Sahih [no. 736])`, "list"],
      [`Bandingkan ${ayah} (ayat (kursi)); 2:256.`, `${ayah} (ayat (kursi)); 2:256`, "list"],
      [`Bandingkan ${ayah} (2:256).`, `${ayah} (2:256)`, "list"],
      [`Bandingkan ${ayah} [2:256].`, `${ayah} [2:256]`, "list"],
      [`Bandingkan ${hadith} (Sahih, nomor 736).`, `${hadith} (Sahih, nomor 736)`, "list"],
      [`Bandingkan ${hadith} (Sahih, no 736).`, `${hadith} (Sahih, no 736)`, "list"],
      [`Bandingkan ${hadith} (Sahih, #736).`, `${hadith} (Sahih, #736)`, "list"],
      [`Bandingkan ${hadith} (Sahih, no. 1).`, `${hadith} (Sahih, no. 1)`, "list"],
      [`Bandingkan ${hadith} “(Sahih, no. 736)”.`, `${hadith} “(Sahih, no. 736)”`, "list"],
      [`Bandingkan ${hadith} {736}.`, `${hadith} {736}`, "list"],
      [`Bandingkan ${hadith} <736>.`, `${hadith} <736>`, "list"],
      [`Bandingkan ${hadith} （736）.`, `${hadith} （736）`, "list"],
      [`Bandingkan ${hadith} “Sahih; no. 736”.`, `${hadith} “Sahih; no. 736”`, "list"],
      [`Bandingkan ${hadith} {Sahih, no. 736}.`, `${hadith} {Sahih, no. 736}`, "list"],
      [`Bandingkan ${hadith} “{no. 736}”.`, `${hadith} “{no. 736}”`, "list"],
      [`Bandingkan ${hadith} （[736]）.`, `${hadith} （[736]）`, "list"],
      [`Bandingkan ${hadith} （Sahih; 736）.`, `${hadith} （Sahih; 736）`, "list"],
      [`Bandingkan ${hadith} “Prophet’s no. 736”.`, `${hadith} “Prophet’s no. 736”`, "list"],
      [`Bandingkan ${hadith} (Prophet’s no. 736).`, `${hadith} (Prophet’s no. 736)`, "list"],
      [`Bandingkan ${hadith} ‘no. 736’.`, `${hadith} ‘no. 736’`, "list"],
      [`Bandingkan ${hadith} "no. 736".`, `${hadith} "no. 736"`, "list"],
      [`Bandingkan ${hadith} “<736>”.`, `${hadith} “<736>”`, "list"],
      [`Bandingkan ${hadith} "<736>".`, `${hadith} "<736>"`, "list"],
      [`Bandingkan ${hadith} ‘<736>’.`, `${hadith} ‘<736>’`, "list"],
      [`Bandingkan ${hadith}; (Sahih) 736.`, `${hadith}; (Sahih) 736`, "list"],
      [`Bandingkan ${hadith}, [no. 736].`, `${hadith}, [no. 736]`, "list"],
    ] as const;
    for (const [text, label, reason] of rows) {
      expect(citationLabelScan(text)).toEqual({ references: [], dropped: [{ label, reason }] });
    }
  });

  it("declines a separator before a decoration and the next address", () => {
    // A decoration may sit between the joiner and the address it introduces; the
    // walk reads through it, so the head still belongs to a compound form.
    const hadith = formatHadithCitation({ collection: "bukhari", hadithNo: "735" });
    const decorations = ["(Sahih)", "[Sahih]", "{Sahih}", "“Sahih”", "（Sahih）"];
    for (const separator of ["; ", ", ", " & ", " + ", " ~ ", " dan ", " atau "]) {
      for (const decoration of decorations) {
        expect(citationLabelScan(`Bandingkan ${hadith}${separator}${decoration} 736.`)).toEqual({
          references: [],
          dropped: [{ label: `${hadith}${separator}${decoration} 736`, reason: "list" }],
        });
      }
    }
    for (const joiner of [" — ", " / "]) {
      for (const decoration of decorations) {
        expect(citationLabelScan(`Bandingkan ${hadith}${joiner}${decoration} 736.`)).toEqual({
          references: [],
          dropped: [{ label: `${hadith}${joiner}${decoration} 736`, reason: "range" }],
        });
      }
    }
  });

  it("declines a graded label joined to another address by every separator", () => {
    // The grade suffix sits between the address and the joiner. The walk reads
    // past it, and every separator the list row accepts starts the same decline.
    const graded = formatHadithCitation({
      collection: "bukhari",
      hadithNo: "735",
      grade: "sahih",
    });
    for (const separator of [
      ", ",
      ",",
      "; ",
      ";",
      " & ",
      "&",
      " + ",
      "+",
      " ~ ",
      "~",
      " dan ",
      " atau ",
      " s.d. ",
      " s/d ",
      " s/d. ",
    ]) {
      expect(citationLabelScan(`Bandingkan ${graded}${separator}736.`)).toEqual({
        references: [],
        dropped: [{ label: `${graded}${separator}736`, reason: "list" }],
      });
    }
    for (const joiner of ["/", "/ ", " / ", " /", "//"]) {
      expect(citationLabelScan(`Bandingkan ${graded}${joiner}736.`)).toEqual({
        references: [],
        dropped: [{ label: `${graded}${joiner}736`, reason: "range" }],
      });
    }
    expect(citationLabelScan(`Bandingkan ${graded}/736/737.`)).toEqual({
      references: [],
      dropped: [{ label: `${graded}/736/737`, reason: "range" }],
    });
  });

  it("declines a separator followed by a number even when the writer meant a count", () => {
    const ayah = formatQuranCitation({ sourceType: "quran", surah: 2, ayah: 255 });
    for (const [text, label] of [
      [`${ayah} ~ 2 menit`, `${ayah} ~ 2`],
      [`${ayah} & 5 ayat`, `${ayah} & 5`],
      [`${ayah}; 2 ayat`, `${ayah}; 2`],
      [`${ayah} + 3 ayat`, `${ayah} + 3`],
      [`${ayah} atau 5 ayat`, `${ayah} atau 5`],
      [`${ayah} dan 5 ayat`, `${ayah} dan 5`],
      [`${ayah}, 5 ayat`, `${ayah}, 5`],
      [`${ayah} + 3`, `${ayah} + 3`],
      [`${ayah} dan 256 ayat`, `${ayah} dan 256`],
      [`${ayah}; 2:256 ayat`, `${ayah}; 2:256`],
    ] as const) {
      expect(citationLabelScan(text)).toEqual({
        references: [],
        dropped: [{ label, reason: "list" }],
      });
    }
    const hadith = formatHadithCitation({ collection: "bukhari", hadithNo: "735" });
    for (const [text, label] of [
      [`${hadith}; 736`, `${hadith}; 736`],
      [`${hadith} & 192`, `${hadith} & 192`],
      [`${hadith} + 3`, `${hadith} + 3`],
      [`${hadith} ~ 4`, `${hadith} ~ 4`],
      [`${hadith}; 736 hadis`, `${hadith}; 736`],
    ] as const) {
      expect(citationLabelScan(text)).toEqual({
        references: [],
        dropped: [{ label, reason: "list" }],
      });
    }
  });

  it("leaves safe grade, bracket or footnote decoration when no joiner follows", () => {
    const hadith = formatHadithCitation({ collection: "bukhari", hadithNo: "735" });
    const reference = {
      label: hadith,
      sourceType: "hadith",
      match: { collection: "bukhari", hadithNo: "735" },
    };
    for (const tail of [
      " (Sahih, Muslim)",
      " (Sahih (Bukhari))",
      " [Sahih]",
      " [Sahih [Bukhari]]",
      ":1",
      "¹",
      " “Sahih”",
      " （Sahih）",
      " ‘Sahih’",
      " “Prophet’s”",
      " (the Prophet’s saying)",
      " (Prophet’s)",
      " “2 menit”",
      " “no problem”",
      ' "2 menit"',
      ' "no problem"',
      " “senyum :)”",
      " “a < b”",
      " “lihat (catatan”",
      " < 736",
      " <",
      " <https://example.com/5>",
      " <Sahih",
      " “< 736”",
      " “<736”",
      " “<Sahih”",
    ]) {
      expect(citationLabelScan(`${hadith}${tail}`)).toEqual({
        references: [reference],
        dropped: [],
      });
    }
    const ayah = formatQuranCitation({ sourceType: "quran", surah: 2, ayah: 255 });
    expect(citationLabelScan(`${ayah} (ayat (kursi))`)).toEqual({
      references: [{ label: ayah, sourceType: "quran", match: { surah: 2, ayah: 255 } }],
      dropped: [],
    });
  });

  it("declines a bracketed numeral as a possible second address", () => {
    const hadith = formatHadithCitation({ collection: "bukhari", hadithNo: "735" });
    for (const tail of [" [1]", " [12]", " [736]", " [no. 736]"]) {
      expect(citationLabelScan(`${hadith}${tail}`)).toEqual({
        references: [],
        dropped: [{ label: `${hadith}${tail}`, reason: "list" }],
      });
    }
  });

  it("declines an unclosed or mismatched bracket tail", () => {
    const hadith = formatHadithCitation({ collection: "bukhari", hadithNo: "735" });
    for (const tail of [
      " (Sahih",
      " (Sahih]",
      " [Sahih",
      " {Sahih",
      " {Sahih]",
      " （Sahih",
      " （Sahih]",
      " “Sahih",
      " “Sahih’",
      " <736",
      " <736]",
    ]) {
      expect(citationLabelScan(`${hadith}${tail}`)).toEqual({
        references: [],
        dropped: [{ label: `${hadith}${tail}`, reason: "list" }],
      });
    }
  });

  it("leaves a word after a separator, a URL and a fraction as prose", () => {
    const ayah = formatQuranCitation({ sourceType: "quran", surah: 2, ayah: 255 });
    const reference = {
      label: ayah,
      sourceType: "quran",
      match: { surah: 2, ayah: 255 },
    };
    for (const tail of [
      " menjelaskan & menegaskan",
      " ataukah",
      " s/dahulu",
      " s.d.nya",
      " dan/atau",
      " https://example.com/5",
      " 1/2",
    ]) {
      expect(citationLabelScan(`${ayah}${tail}`)).toEqual({
        references: [reference],
        dropped: [],
      });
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
  });

  it("declines a parenthetical tail that contains another citation", () => {
    expect(citationLabelScan("HR. Bukhari no. 573(Muslim 735)")).toEqual({
      references: [
        {
          label: "HR. Muslim no. 735",
          sourceType: "hadith",
          match: { collection: "muslim", hadithNo: "735" },
        },
      ],
      dropped: [{ label: "HR. Bukhari no. 573(Muslim 735)", reason: "list" }],
    });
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
    // The lookup declines the compound form; the gate still reads the grammar's
    // span and compares it exactly as before, so the lookup moving cannot make a
    // draft gain or lose the ability to ground. Each spelling is pinned in both
    // directions: the head still grounds when the head row is retrieved, and the
    // second address alone leaves the draft ungrounded.
    const chunkOf = (metadata: Record<string, unknown>): Chunk => ({
      id: `chunk-${JSON.stringify(metadata)}`,
      text: "evidence",
      metadata,
    });
    const retrievedHadith = (hadithNo: string): Chunk =>
      chunkOf({
        citation: formatHadithCitation({ collection: "bukhari", hadithNo }),
        sourceType: "hadith",
        collection: "bukhari",
        hadithNo,
      });
    const retrievedAyah = (ayah: number): Chunk =>
      chunkOf({
        citation: formatQuranCitation({ sourceType: "quran", surah: 2, ayah }),
        sourceType: "quran",
        surah: 2,
        ayah,
      });
    const hadith = formatHadithCitation({ collection: "bukhari", hadithNo: "735" });
    const ayah = formatQuranCitation({ sourceType: "quran", surah: 2, ayah: 255 });
    const separators = [
      ", ",
      ",",
      "; ",
      ";",
      " & ",
      "&",
      " + ",
      "+",
      " ~ ",
      "~",
      " dan ",
      " atau ",
      " s.d. ",
      " s/d ",
      " s/d. ",
      " DAN ",
      " S/D. ",
    ];

    for (const suffix of ["/736", "/ 736", " / 736", " /736", "//736", "/736/737", "/736?"]) {
      const text = `Menurut ${hadith}${suffix}, …`;
      expect(citationLabelScan(text).references).toEqual([]);
      expect(citationSpansIn(text).map((span) => span.label)).toEqual([hadith]);
      expect(validateCitations(text, [retrievedHadith("735")]).grounded).toEqual([hadith]);
      expect(validateCitations(text, [retrievedHadith("736")]).ungrounded).toEqual([hadith]);
    }
    for (const suffix of [
      "/256",
      "/ 256",
      " / 256",
      " /256",
      "//256",
      "/256/257",
      "/256?",
      "/2:256",
      "; 2:256",
      " dan 2:256",
    ]) {
      const text = `Menurut ${ayah}${suffix}, …`;
      expect(citationLabelScan(text).references).toEqual([]);
      expect(citationSpansIn(text).map((span) => span.label)).toEqual([ayah]);
      expect(validateCitations(text, [retrievedAyah(255)]).grounded).toEqual([ayah]);
      expect(validateCitations(text, [retrievedAyah(256)]).ungrounded).toEqual([ayah]);
    }
    for (const text of [
      `Menurut ${hadith} (Sahih); 736, …`,
      `Menurut ${hadith} (Sahih) & 736, …`,
      `Menurut ${hadith} (Sahih)/736, …`,
      `Menurut **${hadith} (Sahih)**; 736, …`,
      `Menurut [${hadith}]; 736, …`,
    ]) {
      expect(citationLabelScan(text).references).toEqual([]);
      expect(citationSpansIn(text).map((span) => span.label)).toEqual([hadith]);
      expect(validateCitations(text, [retrievedHadith("735")]).grounded).toEqual([hadith]);
      expect(validateCitations(text, [retrievedHadith("736")]).ungrounded).toEqual([hadith]);
    }
    for (const text of [
      `Menurut ${ayah} (ayat kursi); 256, …`,
      `Menurut ${ayah} (ayat kursi) & 256, …`,
      `Menurut ${ayah} (ayat kursi)/256, …`,
      `Menurut **${ayah}**; 256, …`,
      `Menurut [${ayah}]; 256, …`,
    ]) {
      expect(citationLabelScan(text).references).toEqual([]);
      expect(citationSpansIn(text).map((span) => span.label)).toEqual([ayah]);
      expect(validateCitations(text, [retrievedAyah(255)]).grounded).toEqual([ayah]);
      expect(validateCitations(text, [retrievedAyah(256)]).ungrounded).toEqual([ayah]);
    }
    for (const text of [
      `Menurut ${hadith} “(Sahih, no. 736)”, …`,
      `Menurut ${hadith} {736}, …`,
      `Menurut ${hadith} <736>, …`,
      `Menurut ${hadith} （736）, …`,
      `Menurut ${hadith} “{no. 736}”, …`,
      `Menurut ${hadith} {Sahih, no. 736}, …`,
      `Menurut ${hadith} “Sahih; no. 736”, …`,
      `Menurut ${hadith} （Sahih; 736）, …`,
      `Menurut ${hadith} （[736]）, …`,
      `Menurut ${hadith}; (Sahih) 736, …`,
      `Menurut ${hadith}, [no. 736], …`,
    ]) {
      expect(citationLabelScan(text).references).toEqual([]);
      expect(citationSpansIn(text).map((span) => span.label)).toEqual([hadith]);
      expect(validateCitations(text, [retrievedHadith("735")]).grounded).toEqual([hadith]);
      expect(validateCitations(text, [retrievedHadith("736")]).ungrounded).toEqual([hadith]);
    }
    for (const text of [
      `Menurut ${ayah} “(Sahih, no. 736)”, …`,
      `Menurut ${ayah} {736}, …`,
      `Menurut ${ayah} <736>, …`,
      `Menurut ${ayah} （736）, …`,
      `Menurut ${ayah} “{no. 736}”, …`,
      `Menurut ${ayah} {Sahih, no. 736}, …`,
      `Menurut ${ayah} “Sahih; no. 736”, …`,
      `Menurut ${ayah} （Sahih; 736）, …`,
      `Menurut ${ayah} （[736]）, …`,
      `Menurut ${ayah}; (ayat kursi) 2:256, …`,
      `Menurut ${ayah}, [2:256], …`,
    ]) {
      expect(citationLabelScan(text).references).toEqual([]);
      expect(citationSpansIn(text).map((span) => span.label)).toEqual([ayah]);
      expect(validateCitations(text, [retrievedAyah(255)]).grounded).toEqual([ayah]);
      expect(validateCitations(text, [retrievedAyah(256)]).ungrounded).toEqual([ayah]);
    }
    for (const separator of separators) {
      const text = `Menurut ${hadith}${separator}736, …`;
      expect(citationLabelScan(text).references).toEqual([]);
      expect(citationSpansIn(text).map((span) => span.label)).toEqual([hadith]);
      expect(validateCitations(text, [retrievedHadith("735")]).grounded).toEqual([hadith]);
      expect(validateCitations(text, [retrievedHadith("736")]).ungrounded).toEqual([hadith]);
    }
    for (const separator of separators) {
      const text = `Menurut ${ayah}${separator}256, …`;
      expect(citationLabelScan(text).references).toEqual([]);
      expect(citationSpansIn(text).map((span) => span.label)).toEqual([ayah]);
      expect(validateCitations(text, [retrievedAyah(255)]).grounded).toEqual([ayah]);
      expect(validateCitations(text, [retrievedAyah(256)]).ungrounded).toEqual([ayah]);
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
