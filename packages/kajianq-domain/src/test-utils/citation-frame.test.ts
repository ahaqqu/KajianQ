import { describe, expect, it } from "vite-plus/test";
import type { ChatCitation } from "@app/contracts";
import type { Chunk } from "@app/rag-core";
import { withTextLayers } from "../chunk-text-layers";
import { formatKitabCitation } from "../kitab-source";
import type { GroundedPassage } from "./citation-frame";
import { citationFrameOf } from "./citation-frame";

const citation = (label: string, carrier = `chunk-${label}`): ChatCitation => ({
  label,
  carrier,
  arabic: "النص",
  machineTranslated: false,
});

/**
 * A retrieved chunk: the printed citation the ingester wrote and the Arabic layer
 * the retrieval paths attach through `withTextLayers`.
 */
const chunkOf = (
  label: string,
  { textAr = `نص ${label}`, text = `matn of ${label}` }: { textAr?: string; text?: string } = {},
): Chunk => ({
  id: `chunk-${label}`,
  text,
  metadata: withTextLayers({ citation: label }, textAr, null),
});

/** The display fields the frame ships for a chunk; the frame derives its identity. */
const payload: GroundedPassage["citation"] = { arabic: "النص", machineTranslated: false };

/** One retrieved passage: the chunk and the payload shipped for it. */
const passage = (label: string): GroundedPassage => ({ chunk: chunkOf(label), citation: payload });

/**
 * The helper's contract is the producer's: every frame is derived through
 * `citationSpansIn` and `groundingLabelsFor` from the labels each chunk makes
 * known, so these cases pin the shapes the server ships and a display test must
 * be able to build.
 */
describe("citationFrameOf — the frame the server's own rule derives", () => {
  it("grounds a kitab span through the work its preceding prose names", () => {
    // The chunk carries the printed label the ingester writes; the address the
    // answer writes after it is the chunk's second known label, derived through
    // the producer. Label equality ships no occurrence; the gate's work
    // resolution ships the carrier, and the payload keeps the occurrence's span
    // label.
    const printed = formatKitabCitation({ workId: "al-umm", volume: 1, page: 42 });
    const answer = "Menurut Al-Umm, Imam Syafi'i, Jilid 1, Hal. 42, wudu batal.";
    expect(citationFrameOf(answer, [passage(printed)])).toEqual({
      citations: [citation("Jilid 1, Hal. 42", `chunk-${printed}`)],
      occurrences: [{ label: "Jilid 1, Hal. 42", carrier: `chunk-${printed}`, start: 30, end: 46 }],
    });
  });

  it("grounds a bare kitab address its printed label makes known", () => {
    // The answer names no work, so the address alone has to ground; the chunk
    // makes it known through the printed label that embeds it, and the frame
    // ships the chunk at the address's own range.
    const printed = formatKitabCitation({ workId: "al-umm", volume: 1, page: 42 });
    const answer = "Dalilnya Jilid 1, Hal. 42 jelas.";
    expect(citationFrameOf(answer, [passage(printed)])).toEqual({
      citations: [citation("Jilid 1, Hal. 42", `chunk-${printed}`)],
      occurrences: [{ label: "Jilid 1, Hal. 42", carrier: `chunk-${printed}`, start: 9, end: 25 }],
    });
  });

  it("drops a passage whose chunk's Arabic layer is empty", () => {
    // The server's frame drops a chunk with no Arabic display text before it reads
    // a label, so the address this chunk's printed label embeds claims nothing.
    const printed = formatKitabCitation({ workId: "al-umm", volume: 1, page: 42 });
    const empty: GroundedPassage = {
      chunk: chunkOf(printed, { textAr: " ", text: " " }),
      citation: payload,
    };
    expect(citationFrameOf("Dalilnya Jilid 1, Hal. 42 jelas.", [empty])).toEqual({
      citations: [],
      occurrences: [],
    });
  });

  it("drops a chunk whose Arabic layer is empty even when its own text is not", () => {
    // The retrieval chunk's text is the stored translation on the translation
    // track; the server's frame drops the chunk on its empty Arabic, so the
    // helper reads the attached layer.
    const printed = formatKitabCitation({ workId: "al-umm", volume: 1, page: 42 });
    const translationOnly: GroundedPassage = {
      chunk: chunkOf(printed, { textAr: "  ", text: "the translation" }),
      citation: payload,
    };
    expect(citationFrameOf("Dalilnya Jilid 1, Hal. 42 jelas.", [translationOnly])).toEqual({
      citations: [],
      occurrences: [],
    });
  });

  it("reads no display text from a chunk built without the attached Arabic layer", () => {
    // Retrieval always attaches the layer; a chunk built without it is out of
    // contract. The helper never falls back to the chunk's own text, so the
    // translation it carries cannot ground a label the server's row lacks.
    const printed = formatKitabCitation({ workId: "al-umm", volume: 1, page: 42 });
    const noLayer: GroundedPassage = {
      chunk: {
        id: `chunk-${printed}`,
        text: "the translation",
        metadata: { citation: printed },
      },
      citation: payload,
    };
    expect(citationFrameOf("Dalilnya Jilid 1, Hal. 42 jelas.", [noLayer])).toEqual({
      citations: [],
      occurrences: [],
    });
  });

  it("does not count an empty-text chunk's claim when a live chunk grounds the address", () => {
    // The empty chunk is no claimant, so the address is one work's — the shape
    // the server grounds to the live chunk instead of refusing as ambiguous.
    const umm = formatKitabCitation({ workId: "al-umm", volume: 1, page: 42 });
    const ihya = formatKitabCitation({ workId: "ihya", volume: 1, page: 42 });
    const emptyIhya: GroundedPassage = {
      chunk: chunkOf(ihya, { textAr: "", text: "" }),
      citation: payload,
    };
    const frame = citationFrameOf("Dalilnya Jilid 1, Hal. 42 jelas.", [passage(umm), emptyIhya]);
    expect(frame.occurrences).toEqual([
      { label: "Jilid 1, Hal. 42", carrier: `chunk-${umm}`, start: 9, end: 25 },
    ]);
    expect(frame.citations).toEqual([citation("Jilid 1, Hal. 42", `chunk-${umm}`)]);
  });

  it("resolves one address under two works per occurrence from the preceding prose", () => {
    const umm = formatKitabCitation({ workId: "al-umm", volume: 1, page: 42 });
    const ihya = formatKitabCitation({ workId: "ihya", volume: 1, page: 42 });
    const answer = `Menurut ${umm}, wudu batal. Menurut ${ihya}, air musta'mal.`;
    const frame = citationFrameOf(answer, [passage(umm), passage(ihya)]);
    expect(frame.occurrences.map(({ carrier, label }) => ({ carrier, label }))).toEqual([
      { carrier: `chunk-${umm}`, label: "Jilid 1, Hal. 42" },
      { carrier: `chunk-${ihya}`, label: "Jilid 1, Hal. 42" },
    ]);
    expect(frame.citations.map(({ carrier, label }) => ({ carrier, label }))).toEqual([
      { carrier: `chunk-${umm}`, label: "Jilid 1, Hal. 42" },
      { carrier: `chunk-${ihya}`, label: "Jilid 1, Hal. 42" },
    ]);
  });

  it("grounds a written range on the addresses it declares and keeps its label", () => {
    const frame = citationFrameOf("Lihat QS. 3:1-2.", [passage("QS. 3:1"), passage("QS. 3:2")]);
    expect(frame.occurrences).toEqual([
      { label: "QS. 3:1-2", carrier: "chunk-QS. 3:1", start: 6, end: 15 },
    ]);
    expect(frame.citations).toEqual([citation("QS. 3:1-2", "chunk-QS. 3:1")]);
  });

  it("ships neither an occurrence nor a payload for a span nothing grounds", () => {
    const answer = "Dalilnya QS. 9:99 jelas.";
    expect(citationFrameOf(answer, [passage("QS. 2:255"), passage("Jilid 1, Hal. 34")])).toEqual({
      citations: [],
      occurrences: [],
    });
  });

  it("rejects a payload carrying the frame's own label and carrier, and derives its own", () => {
    const printed = formatKitabCitation({ workId: "al-umm", volume: 1, page: 42 });
    const full: ChatCitation = citation("EVIL", "EVIL");
    // @ts-expect-error — `label` and `carrier` are closed on the payload type.
    const withIdentity: GroundedPassage = { chunk: chunkOf(printed), citation: full };
    expect(citationFrameOf("Dalilnya Jilid 1, Hal. 42 jelas.", [withIdentity])).toEqual({
      citations: [citation("Jilid 1, Hal. 42", `chunk-${printed}`)],
      occurrences: [{ label: "Jilid 1, Hal. 42", carrier: `chunk-${printed}`, start: 9, end: 25 }],
    });
  });

  it("writes its own label and carrier over one a cast payload carries", () => {
    // The type closure is compile-time only; a payload that reached the helper
    // through a cast still cannot name the frame's identity.
    const printed = formatKitabCitation({ workId: "al-umm", volume: 1, page: 42 });
    const injected: GroundedPassage = {
      chunk: chunkOf(printed),
      citation: {
        ...payload,
        label: "EVIL",
        carrier: "EVIL",
      } as unknown as GroundedPassage["citation"],
    };
    expect(citationFrameOf("Dalilnya Jilid 1, Hal. 42 jelas.", [injected]).occurrences).toEqual([
      { label: "Jilid 1, Hal. 42", carrier: `chunk-${printed}`, start: 9, end: 25 },
    ]);
  });
});
