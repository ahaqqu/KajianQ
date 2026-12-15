import { describe, expect, it } from "vite-plus/test";
import type { ChatCitation } from "@app/contracts";
import { citationFrameOf } from "./citation-frame";

const citation = (label: string, carrier = `chunk-${label}`): ChatCitation => ({
  label,
  carrier,
  arabic: "النص",
  machineTranslated: false,
});

/**
 * The helper's contract is the producer's: every frame is derived through
 * `citationSpansIn` and `groundingLabelsFor`, so these cases pin the shapes the
 * server ships and a display test must be able to build.
 */
describe("citationFrameOf — the frame the server's own rule derives", () => {
  it("grounds a kitab span through the work its preceding prose names", () => {
    // The chunk's known label is the printed label, not the address the answer
    // writes after it. Label equality ships no occurrence; the gate's work
    // resolution ships the carrier, and the payload keeps the occurrence's span
    // label.
    const answer = "Menurut Al-Umm, Imam Syafi'i, Jilid 1, Hal. 42, wudu batal.";
    const known = "Al-Umm, Imam Syafi'i, Jilid 1, Hal. 42";
    expect(citationFrameOf(answer, [{ knownLabel: known, citation: citation(known) }])).toEqual({
      citations: [citation("Jilid 1, Hal. 42", `chunk-${known}`)],
      occurrences: [{ label: "Jilid 1, Hal. 42", carrier: `chunk-${known}`, start: 30, end: 46 }],
    });
  });

  it("resolves one address under two works per occurrence from the preceding prose", () => {
    const answer =
      "Menurut Al-Umm, Imam Syafi'i, Jilid 1, Hal. 42, wudu batal. " +
      "Menurut Ihya, Jilid 1, Hal. 42, air musta'mal.";
    const umm = "Al-Umm, Imam Syafi'i, Jilid 1, Hal. 42";
    const ihya = "Ihya, Jilid 1, Hal. 42";
    const frame = citationFrameOf(answer, [
      { knownLabel: umm, citation: citation(umm) },
      { knownLabel: ihya, citation: citation(ihya) },
    ]);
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
    const frame = citationFrameOf("Lihat QS. 3:1-2.", [
      { knownLabel: "QS. 3:1", citation: citation("QS. 3:1") },
      { knownLabel: "QS. 3:2", citation: citation("QS. 3:2") },
    ]);
    expect(frame.occurrences).toEqual([
      { label: "QS. 3:1-2", carrier: "chunk-QS. 3:1", start: 6, end: 15 },
    ]);
    expect(frame.citations).toEqual([citation("QS. 3:1-2", "chunk-QS. 3:1")]);
  });

  it("ships neither an occurrence nor a payload for a span nothing grounds", () => {
    const answer = "Dalilnya QS. 9:99 jelas.";
    expect(
      citationFrameOf(answer, [
        { knownLabel: "QS. 2:255", citation: citation("QS. 2:255") },
        { knownLabel: "Jilid 1, Hal. 34", citation: citation("Jilid 1, Hal. 34") },
      ]),
    ).toEqual({ citations: [], occurrences: [] });
  });
});
