import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { cleanKitabText, KitabParseError, lexKitabText } from "./kitab-markdown";

/**
 * The mARkdown lexer against REAL excerpts of the staged Al-Umm transcription
 * (Shamela book 1655, Dār al-Maʿrifa 1410 H) and against synthetic lines for the
 * shapes the excerpt does not happen to carry.
 *
 * The properties under test are the ones a wrong reading would silently corrupt:
 * a page marker is a milestone and never body text, a wrapped heading is read
 * whole, and a line the format does not define fails the lex instead of
 * vanishing from the corpus.
 */

const FIXTURES = resolve(import.meta.dirname, "fixtures/kitab");
const read = (name: string) => readFile(resolve(FIXTURES, name), "utf8");

describe("kitab mARkdown lexer", () => {
  it("reads the real opening excerpt: metadata, page milestones, headings and paragraphs", async () => {
    const lex = lexKitabText(await read("al-umm-opening.txt"));

    // The header block is metadata, never body text.
    expect(lex.meta.present).toBe(true);
    expect(lex.meta.publisher).toContain("المعرفة");
    expect(lex.meta.year).toContain("1410");
    expect(lex.meta.volumes).toBe(8);
    expect(lex.meta.authorDiedHijri).toBe(204);

    const pages = lex.marks.filter((m) => m.kind === "page");
    expect(pages.map((p) => (p.kind === "page" ? `${p.volume}:${p.page}` : ""))).toEqual([
      "0:0",
      "1:16",
      "1:17",
    ]);
    const headings = lex.marks.filter((m) => m.kind === "heading");
    expect(headings.map((h) => (h.kind === "heading" ? h.label : ""))).toEqual([
      "كتاب الطهارة",
      "الماء الذي ينجس والذي لا ينجس",
      "الماء الراكد",
    ]);
    // No marker line reached the reading track.
    for (const mark of lex.marks) {
      if (mark.kind !== "text") continue;
      expect(mark.text).not.toContain("PageV");
      expect(mark.text).not.toContain("~~");
    }
  });

  it("keeps the raw span verbatim beside the cleaned reading track", async () => {
    const lex = lexKitabText(await read("al-umm-opening.txt"));
    const withFolio = lex.marks.find((m) => m.kind === "text" && m.raw.includes("ms0001"));
    expect(withFolio?.kind).toBe("text");
    if (withFolio?.kind !== "text") return;
    // The folio marker is the digitization's, not the work's words.
    expect(withFolio.text).not.toContain("ms0001");
    expect(withFolio.raw).toContain("ms0001");
    expect(withFolio.raw).toContain("~~");
  });

  it("reads a heading the conversion wrapped across lines as one heading", async () => {
    const lex = lexKitabText(await read("al-umm-heading-continuation.txt"));
    const headings = lex.marks.filter((m) => m.kind === "heading");
    expect(headings).toHaveLength(1);
    const label = headings[0]?.kind === "heading" ? headings[0].label : "";
    expect(label).toContain("باب الشهادة");
    expect(label).toContain("الإقرار بالرضاع");
    // Neither the wrapping bracket nor the stray markup survives into the label.
    expect(label).not.toContain("[");
    expect(label).not.toContain("span");
  });

  it("drops a heading that carries no label instead of opening an anonymous bab", () => {
    const lex = lexKitabText("### | \n### | [كتاب الطهارة]\n# text\n");
    expect(lex.marks.filter((m) => m.kind === "heading")).toHaveLength(1);
    expect(lex.stats.emptyHeadings).toBe(1);
  });

  it("ends the paragraph at an inline page marker and keeps the marker out of the text", () => {
    const lex = lexKitabText("# قال الشافعي PageV08P091 ms3959\n");
    // The words before the marker belong to the page that was open, so the text
    // mark comes first and the marker closes it.
    expect(lex.marks.map((m) => m.kind)).toEqual(["text", "page"]);
    expect(lex.marks[1]).toMatchObject({ kind: "page", volume: 8, page: 91 });
    const text = lex.marks[0];
    expect(text?.kind === "text" ? text.text : "").toBe("قال الشافعي");
  });

  it("starts a paragraph from a leading continuation line rather than losing it", () => {
    const lex = lexKitabText("~~أرضعت.\n");
    expect(lex.marks).toHaveLength(1);
    expect(lex.marks[0]?.kind === "text" ? lex.marks[0].text : "").toBe("أرضعت.");
    expect(lex.stats.continuations).toBe(1);
  });

  it("refuses a line the format does not define, with its line number", () => {
    let error: unknown;
    try {
      lexKitabText("an unmarked line the format does not define\n");
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(KitabParseError);
    expect((error as KitabParseError).reason).toBe("unclassified-line");
    expect((error as KitabParseError).line).toBe(1);
  });

  it("cleans only the digitization's residue, never the work's words", () => {
    expect(cleanKitabText("قال  الله </span> PageV01P016 ms0004 عز وجل")).toBe("قال الله عز وجل");
    // The edition's own verse reference is part of the passage.
    expect(cleanKitabText("[المائدة: 6] الآية")).toBe("[المائدة: 6] الآية");
  });
});
